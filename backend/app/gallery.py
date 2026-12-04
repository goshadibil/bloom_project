import base64
from hashlib import sha256
from io import BytesIO
import re
import secrets
from unicodedata import category, normalize

from PIL import Image, ImageOps
from sqlalchemy import or_, select, update
from sqlalchemy.dialects.sqlite import insert

from .db import GalleryEntry, GalleryGeneration, GalleryPublication, GalleryVerifiedGeneration, Generation, Order


GALLERY_SIZE = 6
VISIBLE_STATUSES = ("review", "proposed", "approved", "completed")
IMAGE_DATA = re.compile(r"data:image/(?:png|jpeg|webp);base64,([A-Za-z0-9+/=]+)")
PROFANITY = re.compile(
    r"\b(?:бля(?:[дт]\w*)?|сука\w*|суч[ка]\w*|муда\w*|гандон\w*|говн\w*|дерьм\w*|залуп\w*|"
    r"п[ие]зд\w*|(?:(?:на|по|за|до|вы|о|от|про|пере|разъ|оху))?ху[йеяюи]\w*|"
    r"(?:(?:на|за|вы|по|от|подъ|разъ|съ))?[её]б(?:а|л|у|ё|и|н|е|о)\w*|"
    r"fuck\w*|shit\w*|bitch\w*|asshole\w*|suka\w*|blya\w*|pizd\w*|khuy\w*)\b",
    re.IGNORECASE,
)
PRIVATE_DETAILS = re.compile(
    r"[@#_:/\\]|\d[\d(). -]{5,}\d|\b\d{4,}\b|\b(?:https?|www|email|e-mail|telegram|whatsapp|instagram|адрес\w*|телефон\w*|"
    r"паспорт\w*|снилс\w*|фамил\w*|позвон\w*|улиц\w*|квартир\w*|подъезд\w*|"
    r"домофон\w*|достав\w*|[эе]лектронн\w*|почт(?:а|у|е|ой|ов\w*))\b|\b[\w-]+\.(?:рф|ru|com|net|org|io|me|ai|test)\b",
    re.IGNORECASE,
)
POSSIBLE_NAME = re.compile(
    r"\b[А-ЯЁA-Z][а-яёa-z]{2,}\s+[А-ЯЁA-Z][а-яёa-z]{2,}\b|"
    r"(?i:\b(?:для|передать|вручить|подписать|имя|получатель)\s+)[А-ЯЁA-Z][а-яёa-z]{2,}\b"
)
VARIANT_FIELDS = ("id", "kind", "name", "color", "hex", "width", "quantity", "is_greenery")


def public_wishes(text, contact=None):
    if not text:
        return None
    normalized = "".join(char for char in normalize("NFKC", text) if category(char) != "Cf")
    normalized = " ".join(normalized.split())
    if not normalized or PROFANITY.search(normalized) or PRIVATE_DETAILS.search(normalized) or POSSIBLE_NAME.search(normalized):
        return None
    private_name = (contact or {}).get("name", "").casefold().replace("ё", "е")
    candidate = normalized.casefold().replace("ё", "е")
    for word in re.findall(r"[^\W\d_]{3,}", private_name):
        if re.search(rf"\b{re.escape(word)}(?:[а-я]{{0,3}})\b", candidate):
            return None
    return normalized if len(normalized) <= 180 else normalized[:179].rstrip() + "…"


def public_variant(variant):
    return {key: variant[key] for key in VARIANT_FIELDS if key in variant} if variant else None


def add_entry(session, order_key, generation_id, completed):
    session.execute(insert(GalleryEntry).values(
        id=secrets.token_urlsafe(24), order_key=order_key, generation_id=generation_id, completed=completed,
    ).on_conflict_do_nothing(index_elements=[GalleryEntry.order_key]))


def set_publication(session, order_key, allowed):
    session.add(GalleryPublication(order_key=order_key, allowed=allowed))


def publication_allowed(session, order_key):
    publication = session.get(GalleryPublication, order_key)
    return bool(publication and publication.allowed)


def backfill_entries(session):
    orders = session.execute(
        select(Order.key, Order.status, Order.history, Order.created, GalleryEntry.id, GalleryEntry.completed)
        .outerjoin(GalleryPublication, GalleryPublication.order_key == Order.key)
        .outerjoin(GalleryEntry, GalleryEntry.order_key == Order.key)
        .where(GalleryPublication.order_key.is_(None))
    ).all()
    for key, status, history, created, gallery_id, completed in orders:
        if status != "completed" or gallery_id is None:
            set_publication(session, key, False)
            continue
        accepted = next((event["at"] for event in history if event.get("action") == "take" and event.get("at")), None)
        session.add(GalleryPublication(order_key=key, allowed=True, accepted=accepted or completed or created, legacy=True))


def record_transition(session, order_key, action, generation_id, at):
    if action not in {"take", "approve", "accept"}:
        return
    publication = session.get(GalleryPublication, order_key)
    if not publication or not publication.allowed:
        return
    if action == "take":
        publication.accepted = at
        add_entry(session, order_key, generation_id, at)
    else:
        session.execute(update(GalleryEntry).where(GalleryEntry.order_key == order_key).values(generation_id=generation_id))


def recent_entries(session):
    latest = session.execute(
        select(
            GalleryEntry.id, GalleryEntry.generation_id, Order.snapshot, Order.contact, Generation.mode, Generation.wishes,
            Generation.image.is_not(None).label("has_image"), GalleryGeneration.publishable, GalleryPublication.legacy,
            GalleryVerifiedGeneration.id.is_not(None).label("verified"), GalleryVerifiedGeneration.caption,
        )
        .join(Order, Order.key == GalleryEntry.order_key)
        .join(GalleryPublication, GalleryPublication.order_key == Order.key)
        .outerjoin(Generation, Generation.id == GalleryEntry.generation_id)
        .outerjoin(GalleryGeneration, GalleryGeneration.id == Generation.id)
        .outerjoin(GalleryVerifiedGeneration, GalleryVerifiedGeneration.id == Generation.id)
        .where(
            Order.status.in_(VISIBLE_STATUSES), GalleryPublication.allowed, GalleryPublication.accepted.is_not(None),
            or_(~GalleryPublication.legacy, GalleryEntry.generation_id.is_not_distinct_from(Order.active_image)),
        )
        .order_by(GalleryPublication.accepted.desc(), GalleryEntry.id.desc())
        .limit(GALLERY_SIZE)
    ).all()
    return list(reversed(latest))


def caption_for(entry):
    return public_wishes(entry.wishes, entry.contact) if entry.legacy else entry.caption


def can_publish_photo(entry, wishes):
    if not entry.has_image:
        return False
    if not entry.legacy:
        return entry.verified and entry.mode in {"demo", "real"}
    if entry.wishes and wishes is None:
        return False
    if entry.mode == "demo":
        return entry.publishable is True
    legacy_safe = entry.publishable is None and not entry.snapshot.get("postcard")
    return entry.mode == "real" and (entry.publishable is True or legacy_safe)


def photo_version(entry):
    return sha256(f"{entry.id}:{entry.generation_id}".encode()).hexdigest()[:16]


def gallery_cards(session):
    result = []
    for entry in recent_entries(session):
        wishes = caption_for(entry)
        photo = can_publish_photo(entry, wishes)
        kind = "demo" if entry.mode == "demo" else "final" if photo else "unavailable"
        snapshot = entry.snapshot
        result.append({
            "id": entry.id, "image_kind": kind,
            "image_url": f"/api/gallery/{entry.id}/image?v={photo_version(entry)}" if photo else None,
            "wishes": wishes, "wishes_hidden": bool(entry.wishes and wishes is None),
            "items": [public_variant(variant) for variant in snapshot["items"]],
            "packaging": public_variant(snapshot["packaging"]), "ribbon": public_variant(snapshot["ribbon"]),
            "style": snapshot["style"],
        })
    return result


def gallery_photo(session, entry_id, version=None):
    entry = next((row for row in recent_entries(session) if row.id == entry_id), None)
    if entry is None or not can_publish_photo(entry, caption_for(entry)):
        return None
    if version is not None and version != photo_version(entry):
        return None
    image = session.scalar(select(Generation.image).where(Generation.id == entry.generation_id))
    if not image or len(image) > 12_000_000:
        return None
    data = IMAGE_DATA.fullmatch(image)
    if data is None:
        return None
    try:
        with Image.open(BytesIO(base64.b64decode(data[1], validate=True))) as raw:
            if raw.format not in {"PNG", "JPEG", "WEBP"} or raw.width * raw.height > 8_000_000:
                return None
            pixels = ImageOps.exif_transpose(raw).convert("RGBA")
            clean = Image.new("RGBA", pixels.size)
            clean.paste(pixels)
            output = BytesIO()
            clean.save(output, "PNG")
            return output.getvalue()
    except (OSError, ValueError, Image.DecompressionBombError):
        return None
