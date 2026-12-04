from contextlib import contextmanager
from datetime import datetime, timezone
from hashlib import pbkdf2_hmac, sha256
from pathlib import Path
from threading import Lock
from time import time
from typing import Annotated, Literal
from uuid import UUID
import base64
import binascii
import hmac
import os
import re
import secrets

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import Field
from sqlalchemy import create_engine, delete, select, update
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session as Database

from . import ai, gallery
from .ai_scope import (
    ImageWishError, UnparsedImageWish, image_description, image_wish, postcard_topic, scoped_advice, verify_image_wish,
)
from .catalog import Bouquet, CATALOG, Input, StockConflict, quote, snapshot_composition
from .db import IMAGE_QUOTA_TIMEZONE, Base, CatalogEntry, DailyQuota, DraftSubmission, FlowerStock, GalleryVerifiedGeneration, Generation, ImageUsage, Order, Session, User

ROOT = Path(__file__).resolve().parents[2]
load_dotenv(ROOT / ".env")
LIFETIME = 60 * 60 * 24 * 14
INITIAL_FLOWER_STOCK = 24
IMAGE_LEASE_SECONDS = 300
KEY = re.compile(r"^[A-Za-z0-9_-]{32,64}$")
Password = Annotated[str, Field(min_length=8, max_length=100)]
Message = Annotated[str, Field(max_length=800)]
ReferenceImage = Annotated[str, Field(max_length=3_000_000, pattern=r"^data:image/png;base64,[A-Za-z0-9+/]+={0,2}$")]


class Credentials(Input):
    email: Annotated[str, Field(min_length=3, max_length=160, pattern=r"^[^\s@]+@[^\s@]+\.[^\s@]+$")]
    password: Password


class AdviceTurn(Input):
    role: Literal["user", "assistant"]
    text: Annotated[str, Field(min_length=1, max_length=800)]


class Advice(Input):
    bouquet: Bouquet
    message: Annotated[str, Field(min_length=1, max_length=800)]
    budget: Annotated[int, Field(ge=1, le=99999999)] | None = None
    history: Annotated[list[AdviceTurn], Field(max_length=8)] = Field(default_factory=list)


class Greeting(Input):
    message: Annotated[str, Field(min_length=1, max_length=800)]


class GenerationInput(Input):
    bouquet: Bouquet | None = None
    wishes: Message = ""
    order_key: str | None = None
    draft_id: UUID | None = None
    reference_image: ReferenceImage | None = None
    previous_image_id: Annotated[str, Field(pattern=KEY.pattern)] | None = None


class Submit(Input):
    bouquet: Bouquet
    image_id: str | None = None
    image_ids: Annotated[list[str], Field(max_length=16)] = Field(default_factory=list)
    comment: Message = ""
    draft_id: UUID | None = None
    publish_in_gallery: Annotated[bool, Field(strict=True)] = True


class Contact(Input):
    name: Annotated[str, Field(min_length=4, max_length=120)]
    phone: Annotated[str, Field(min_length=7, max_length=28, pattern=r"^[+\d ()-]+$")]
    address: Annotated[str, Field(min_length=5, max_length=200)]


class OrderAction(Input):
    action: Literal["take", "approve", "refuse", "propose", "accept", "request_new", "resend", "checkout", "claim"]
    message: Message = ""
    image_id: str | None = None
    contact: Contact | None = None


class APIError(HTTPException):
    def __init__(self, status, code, detail):
        super().__init__(status, detail)
        self.code = code


def now():
    return datetime.now(timezone.utc).isoformat()


def password_hash(password, salt=None):
    salt = salt or secrets.token_hex(16)
    return salt + "$" + pbkdf2_hmac("sha256", password.encode(), salt.encode(), 240_000).hex()


def token_hash(token):
    return sha256(token.encode()).hexdigest()


def create_app(database_url=None):
    secure = os.getenv("PUBLIC_DEPLOY", "").lower() == "true"
    florist_email = os.getenv("FLORIST_EMAIL", "florist@bloom.test").lower()
    florist_password = os.getenv("FLORIST_PASSWORD") or ("bloom-demo-florist" if not secure else "")
    if secure and (len(florist_password) < 12 or florist_password == "bloom-demo-florist"):
        raise RuntimeError("При PUBLIC_DEPLOY=true задайте уникальный FLORIST_PASSWORD (не менее 12 символов).")
    database_url = database_url or os.getenv("DATABASE_URL", f"sqlite:///{ROOT / 'bloom.sqlite'}")
    engine = create_engine(database_url, connect_args={"check_same_thread": False} if database_url.startswith("sqlite") else {})
    Base.metadata.create_all(engine)
    login_lock = Lock()
    login_usage: dict[str, int] = {}
    attempt_window = 0

    @contextmanager
    def db():
        with Database(engine, expire_on_commit=False) as session:
            yield session

    def authenticate(session, request):
        token = request.cookies.get("bloom_session", "")
        if not KEY.fullmatch(token):
            return None
        record = session.get(Session, token_hash(token))
        user = session.get(User, record.user_id) if record and record.expiry > time() else None
        return user if user and (user.role != "florist" or user.email == florist_email) else None

    def require_role(user, role):
        if not user:
            raise HTTPException(401, "Войдите в аккаунт.")
        if user.role != role:
            raise HTTPException(403, "Этот раздел доступен другой роли.")

    def write_cookie(response, name, value):
        response.set_cookie(name, value, max_age=LIFETIME, httponly=True, secure=secure, samesite="strict")

    def visitor(request, response):
        token = request.cookies.get("bloom_draft", "")
        if not KEY.fullmatch(token):
            token = secrets.token_urlsafe(27)
            write_cookie(response, "bloom_draft", token)
        return token_hash(token)

    def start_session(session, response, user):
        token = secrets.token_urlsafe(32)
        session.add(Session(digest=token_hash(token), user_id=user.id, expiry=int(time()) + LIFETIME))
        session.commit()
        write_cookie(response, "bloom_session", token)
        return {"email": user.email, "role": user.role}

    def generation_data(item, include_image=False):
        result = {"id": item.id, "snapshot": item.snapshot, "mode": item.mode, "wishes": item.wishes, "created": item.created, "has_image": bool(item.image)}
        if include_image:
            result["image"] = item.image
        return result

    def order_data(session, order, include_details=True, *, show_contact=True, image_role="buyer"):
        result = {
            "key": order.key, "number": order.number, "status": order.status, "snapshot": order.snapshot,
            "created": order.created, "active_image": order.active_image, "proposal_image": order.proposal_image,
        }
        if include_details:
            ids = set(order.images + [order.active_image, order.proposal_image]) - {None}
            usage = session.get(ImageUsage, (order_bouquet(session, order.key), image_role))
            result.update({
                "comment": order.comment, "history": order.history, "contact": order.contact if show_contact else None,
                "claimed": order.owner is not None, "images": [generation_data(item) for item in
                session.scalars(select(Generation).where(Generation.id.in_(ids)).order_by(Generation.created.desc()))],
                "image_attempts": usage.used if usage else 0, "image_limit": image_limit(),
                "publish_in_gallery": gallery.publication_allowed(session, order.key),
            })
        return result

    def get_order(session, key, user):
        order = session.get(Order, key) if KEY.fullmatch(key) else None
        if not order or (order.owner is not None and (not user or user.role != "florist" and user.id != order.owner)):
            raise HTTPException(404, "Заявка не найдена или для неё нужен вход.")
        return order

    def get_image(session, image_id, *, owner, order=None, required=True):
        image = session.get(Generation, image_id)
        shared = order and image and (image.id in order.images or image.order_key == order.key)
        personal = image and image.owner == owner and image.order_key is None
        if not image or not (shared or personal):
            if required:
                raise HTTPException(404, "Визуализация не найдена.")
            return None
        return image

    def own_draft(session, draft_id, owner):
        draft_id = str(draft_id)
        session.execute(insert(DraftSubmission).values(id=draft_id, owner=owner).on_conflict_do_nothing())
        draft = session.get(DraftSubmission, draft_id)
        if draft.owner != owner:
            raise APIError(404, "draft_not_found", "Черновик не найден.")
        return draft

    def order_bouquet(session, order_key):
        draft_id = session.scalar(select(DraftSubmission.id).where(DraftSubmission.order_key == order_key))
        return f"draft:{draft_id}" if draft_id else f"order:{order_key}"

    def reserve_daily(session, day, key, limit, code, message):
        if limit < 1:
            raise APIError(429, code, message)
        statement = insert(DailyQuota).values(day=day, quota=key, used=1).on_conflict_do_update(
            index_elements=["day", "quota"], set_={"used": DailyQuota.used + 1}, where=DailyQuota.used < limit,
        )
        if session.execute(statement).rowcount != 1:
            raise APIError(429, code, message)

    def refund_daily(session, day, key):
        session.execute(update(DailyQuota).where(DailyQuota.day == day, DailyQuota.quota == key, DailyQuota.used > 0)
                        .values(used=DailyQuota.used - 1))

    @contextmanager
    def text_request(request):
        charge = None

        def reserve():
            nonlocal charge
            day = now()[:10]
            with db() as session:
                user = authenticate(session, request)
                if user:
                    key, limit = f"text:account:{user.id}", int(os.getenv("AI_DAILY_TEXT_ACCOUNT", "20"))
                else:
                    address = request.client.host if request.client else "unknown"
                    key, limit = f"text:guest:{token_hash(address)}", int(os.getenv("AI_DAILY_TEXT_GUEST", "10"))
                reserve_daily(session, day, key, limit, "text_daily_limit",
                              "Дневной лимит запросов помощнику исчерпан. Конструктор доступен.")
                session.commit()
                charge = (day, key)

        try:
            yield reserve
        except ai.ProviderRejected:
            if charge:
                with db() as session:
                    refund_daily(session, *charge)
                    session.commit()
            raise

    def image_limit():
        return int(os.getenv("AI_MAX_IMAGE_GENERATIONS_PER_BOUQUET", "5"))

    def reserve_image(session, bouquet, role, mode, owner, user):
        session.execute(insert(ImageUsage).values(bouquet=bouquet, role=role, used=0, lease_expires=0)
                        .on_conflict_do_nothing())
        usage = session.get(ImageUsage, (bouquet, role))
        if usage.lease and usage.lease_expires > time():
            raise APIError(409, "image_in_progress", "Визуализация уже создаётся. Дождитесь результата.")
        if usage.used >= image_limit():
            raise APIError(429, "image_bouquet_limit", "Лимит визуализаций для этого букета исчерпан. Доступен предпросмотр.")
        charges = ()
        if mode == "real":
            day = datetime.now(IMAGE_QUOTA_TIMEZONE).date().isoformat()
            reserve_daily(session, day, "images", int(os.getenv("AI_DAILY_IMAGES", "50")), "image_daily_limit",
                          "Дневной лимит генераций исчерпан. Можно отправить предпросмотр.")
            if user:
                key = f"images:account:{user.id}"
                setting, default = ("AI_DAILY_IMAGES_FLORIST", "50") if role == "florist" else ("AI_DAILY_IMAGES_ACCOUNT", "10")
                reserve_daily(session, day, key, int(os.getenv(setting, default)),
                              "image_account_daily_limit", "Дневной лимит изображений для аккаунта исчерпан.")
            else:
                key = f"images:guest:{owner}"
                reserve_daily(session, day, key, int(os.getenv("AI_DAILY_IMAGES_GUEST", "3")),
                              "image_guest_daily_limit", "Дневной лимит изображений для гостя исчерпан.")
            charges = ((day, "images"), (day, key))
        usage.used += 1
        usage.lease = secrets.token_hex(16)
        usage.lease_expires = int(time()) + IMAGE_LEASE_SECONDS
        session.commit()
        return usage.used, usage.lease, charges

    def finish_image(session, bouquet, role, lease, charges, *, refund=False):
        scope = (ImageUsage.bouquet == bouquet, ImageUsage.role == role)
        session.execute(update(ImageUsage).where(*scope, ImageUsage.lease == lease).values(lease=None, lease_expires=0))
        if refund:
            session.execute(update(ImageUsage).where(*scope, ImageUsage.used > 0).values(used=ImageUsage.used - 1))
            for charge in charges:
                refund_daily(session, *charge)

    with db() as session:
        entries = [
            {"category": category, "id": item["id"], "position": position, "attributes": item}
            for category, items in CATALOG.items() for position, item in enumerate(items)
        ]
        session.execute(insert(CatalogEntry).on_conflict_do_nothing(), entries)
        stored_catalog = {category: [] for category in CATALOG}
        for entry in session.scalars(select(CatalogEntry).order_by(CatalogEntry.position)):
            if entry.category in stored_catalog and entry.category != "postcards":
                stored_catalog[entry.category].append(entry.attributes)
        stored_catalog["postcards"] = CATALOG["postcards"]
        stored_catalog["ribbons"] = [{**item, "price": 0} for item in stored_catalog["ribbons"]]
        session.execute(insert(FlowerStock).on_conflict_do_nothing(), [
            {"id": item["id"], "quantity": INITIAL_FLOWER_STOCK if item["available"] else 0}
            for item in stored_catalog["flowers"]
        ])
        florist = session.scalar(select(User).where(User.email == florist_email))
        if florist is None:
            session.add(User(email=florist_email, password=password_hash(florist_password), role="florist"))
        elif florist.role != "florist":
            raise RuntimeError("FLORIST_EMAIL уже используется покупателем. Укажите другой адрес.")
        elif not hmac.compare_digest(florist.password, password_hash(florist_password, florist.password.split("$")[0])):
            florist.password = password_hash(florist_password)
            session.execute(delete(Session).where(Session.user_id == florist.id))
        gallery.backfill_entries(session)
        session.commit()

    def live_catalog(session):
        quantities = dict(session.execute(select(FlowerStock.id, FlowerStock.quantity)).tuples().all())
        return {**stored_catalog, "flowers": [
            {**item, "stock": quantities.get(item["id"], 0), "available": quantities.get(item["id"], 0) > 0,
             "is_greenery": item["kind"] == "eucalyptus"}
            for item in stored_catalog["flowers"]
        ]}

    def quote_current(session, bouquet, *, required=False):
        return quote(bouquet, required=required, catalog=live_catalog(session))

    app = FastAPI(title="Bloom Studio", version="1.0", description="API конструктора букетов и согласования заявок")

    @app.middleware("http")
    async def security_headers(request, call_next):
        response = await call_next(request)
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["X-Content-Type-Options"] = "nosniff"
        if request.url.path.startswith("/api"):
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.exception_handler(RequestValidationError)
    async def invalid_input(request, exc):
        return JSONResponse(status_code=422, content={"detail": "Проверьте заполнение полей и допустимые значения."})

    @app.exception_handler(StockConflict)
    async def stock_conflict(request, exc):
        return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail, "code": "stock_conflict"})

    @app.exception_handler(APIError)
    async def api_error(request, exc):
        return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail, "code": exc.code})

    @app.get("/api/catalog")
    def catalog(request: Request, response: Response):
        visitor(request, response)
        with db() as session:
            return {"catalog": live_catalog(session), "mode": ai.mode(), "max_stems": 51}

    @app.get("/api/gallery")
    def public_gallery():
        with db() as session:
            return gallery.gallery_cards(session)

    @app.get("/api/gallery/{entry_id}/image", response_class=Response)
    def public_gallery_image(entry_id: str, v: str | None = None):
        if KEY.fullmatch(entry_id):
            with db() as session:
                photo = gallery.gallery_photo(session, entry_id, v)
            if photo:
                return Response(photo, media_type="image/png")
        raise HTTPException(404, "Фото букета недоступно.")

    @app.get("/api/health", include_in_schema=False)
    def health():
        return {"status": "ok"}

    @app.post("/api/quote")
    def calculate(bouquet: Bouquet):
        with db() as session:
            return quote_current(session, bouquet)

    @app.post("/api/advice")
    def consult(payload: Advice, request: Request):
        with db() as session:
            catalog_now = live_catalog(session)
        quote(payload.bouquet, catalog=catalog_now)
        history = [{"role": turn.role, "text": text} for turn in payload.history
                   if (text := scoped_advice(turn.text, followup=True))]
        scoped = scoped_advice(payload.message, followup=bool(history or payload.bouquet.items))
        budget = ai.budget_from(scoped) or payload.budget
        if not scoped:
            return {"mode": ai.mode(), "message": "Помогу с цветами, оформлением и поздравлениями для букета.",
                    "budget": budget, "bouquet": None}
        with text_request(request) as reserve:
            message, proposal = ai.advice(payload.bouquet, scoped, budget, catalog=catalog_now,
                                          history=history, before_request=reserve)
        if proposal:
            with db() as session:
                quote_current(session, proposal)
        return {"mode": ai.mode(), "message": message, "budget": budget, "bouquet": proposal}

    @app.post("/api/postcard-text")
    def postcard(payload: Greeting, request: Request):
        topic = postcard_topic(payload.message)
        if not topic:
            raise APIError(422, "postcard_topic", "Укажите повод или добавьте черновик поздравления для открытки.")
        with text_request(request) as reserve:
            return {"text": ai.postcard_text(topic, before_request=reserve), "mode": ai.mode()}

    @app.post("/api/register", status_code=201)
    def register(payload: Credentials, response: Response):
        with db() as session:
            user = User(email=payload.email.lower(), password=password_hash(payload.password), role="buyer")
            session.add(user)
            try:
                session.flush()
            except IntegrityError:
                raise HTTPException(409, "Аккаунт с таким адресом уже существует.") from None
            return start_session(session, response, user)

    @app.post("/api/login")
    def login(payload: Credentials, request: Request, response: Response):
        nonlocal attempt_window
        address = request.client.host if request.client else "unknown"
        window = int(time()) // 900
        with login_lock:
            if window != attempt_window:
                login_usage.clear()
                attempt_window = window
            login_usage[address] = login_usage.get(address, 0) + 1
            if login_usage[address] > 45:
                raise HTTPException(429, "Слишком много попыток. Попробуйте позже.")
        with db() as session:
            user = session.scalar(select(User).where(User.email == payload.email.lower()))
            salt = user.password.split("$")[0] if user else "0" * 32
            calculated = password_hash(payload.password, salt)
            if not user or not hmac.compare_digest(calculated, user.password) or (user.role == "florist" and user.email != florist_email):
                raise HTTPException(401, "Проверьте почту и пароль.")
            return start_session(session, response, user)

    @app.get("/api/me")
    def me(request: Request):
        with db() as session:
            user = authenticate(session, request)
            return {"email": user.email, "role": user.role} if user else None

    @app.post("/api/logout")
    def logout(request: Request, response: Response):
        with db() as session:
            record = session.get(Session, token_hash(request.cookies.get("bloom_session", "")))
            if record:
                session.delete(record)
                session.commit()
        response.delete_cookie("bloom_session", secure=secure, samesite="strict")
        return {"ok": True}

    def image_target(session, payload, request, owner, *, save_draft=False):
        """Определяет доступный клиенту состав, при необходимости закрепляет черновик."""
        user = authenticate(session, request)
        role = user.role if user else "buyer"
        order = get_order(session, payload.order_key, user) if payload.order_key else None
        if order:
            allowed = {"review", "changes", "proposed"} if role == "florist" else {"changes"}
            if order.status not in allowed:
                raise HTTPException(409, "На этом этапе нельзя изменить визуализацию.")
            snapshot = order.snapshot
            bouquet = order_bouquet(session, order.key)
        elif payload.bouquet:
            draft_id = str(payload.draft_id) if payload.draft_id else None
            draft = None
            if draft_id:
                draft = own_draft(session, draft_id, owner) if save_draft else session.get(DraftSubmission, draft_id)
                if draft and draft.owner != owner:
                    raise APIError(404, "draft_not_found", "Черновик не найден.")
            if draft and draft.order_key:
                raise APIError(409, "draft_submitted", "Букет уже отправлен флористу. Откройте заявку.")
            snapshot = quote_current(session, payload.bouquet, required=True)
            bouquet = f"draft:{draft_id}" if draft_id else f"visitor:{token_hash(owner + repr(snapshot_composition(snapshot)))}"
        else:
            raise HTTPException(422, "Добавьте цветы перед генерацией.")
        return user, role, order, snapshot, bouquet

    @app.post("/api/generate", status_code=201)
    def generate(payload: GenerationInput, request: Request, response: Response):
        try:
            wish = image_wish(payload.wishes)
        except UnparsedImageWish as err:
            if ai.mode() != "real":
                raise APIError(422, err.code, str(err)) from None
            wish = None
        except ImageWishError as err:
            raise APIError(422, err.code, str(err)) from None
        owner = visitor(request, response)
        current_mode = ai.mode()
        if payload.reference_image:
            try:
                reference = base64.b64decode(payload.reference_image.split(",", 1)[1], validate=True)
            except binascii.Error:
                raise HTTPException(422, "Добавьте предпросмотр в формате PNG.") from None
            if not reference.startswith(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"):
                raise HTTPException(422, "Добавьте предпросмотр в формате PNG.")
        if wish is None:
            with db() as session:
                _, _, _, checked_snapshot, _ = image_target(session, payload, request, owner)
            ai.validate_provider("image")
            try:
                # Интерпретация учитывается в текстовой квоте. SQLite открыт только для коротких операций.
                with text_request(request) as reserve:
                    wish = ai.interpret_image_wish(checked_snapshot, payload.wishes, before_request=reserve)
            except ImageWishError as err:
                raise APIError(422, err.code, str(err)) from None

        with db() as session:
            user, role, order, snapshot, bouquet = image_target(session, payload, request, owner, save_draft=True)
            try:
                verify_image_wish(wish, snapshot, payload.wishes)
            except ImageWishError as err:
                raise APIError(422, err.code, str(err)) from None
            if payload.previous_image_id:
                previous = get_image(session, payload.previous_image_id, owner=owner, order=order, required=False)
                if previous and (not order or previous.id in order.images or previous.owner == owner):
                    if snapshot_composition(previous.snapshot) != snapshot_composition(snapshot):
                        raise HTTPException(422, "Предыдущая визуализация относится к другому составу.")
            ai.validate_provider("image")
            attempts, lease, charges = reserve_image(session, bouquet, role, current_mode, owner, user)

        try:
            image = ai.generate(snapshot, wish)
        except Exception as exc:
            with db() as session:
                finish_image(session, bouquet, role, lease, charges, refund=isinstance(exc, ai.ProviderRejected))
                session.commit()
            raise

        with db() as session:
            item = Generation(
                id=secrets.token_urlsafe(24), owner=owner, order_key=order.key if order else None,
                snapshot=snapshot, mode=current_mode, image=image, wishes=payload.wishes, created=now(),
            )
            session.add(item)
            if current_mode == "real" and image:
                session.flush()
                session.add(GalleryVerifiedGeneration(id=item.id, caption=image_description(wish)[1] or None))
            finish_image(session, bouquet, role, lease, charges)
            session.commit()
            return {**generation_data(item), "image_attempts": attempts, "image_limit": image_limit()}

    @app.get("/api/generations/{image_id}")
    def read_image(image_id: str, request: Request, response: Response, order_key: str | None = None):
        owner = visitor(request, response)
        with db() as session:
            order = get_order(session, order_key, authenticate(session, request)) if order_key else None
            item = get_image(session, image_id, owner=owner, order=order)
            if order and item.id not in order.images and item.owner != owner:
                raise HTTPException(404, "Визуализация ещё не отправлена.")
            return generation_data(item, include_image=True)

    @app.post("/api/orders", status_code=201)
    def submit(payload: Submit, request: Request, response: Response):
        owner = visitor(request, response)
        image_ids = list(dict.fromkeys(payload.image_ids + ([payload.image_id] if payload.image_id else [])))
        with db() as session:
            draft = own_draft(session, payload.draft_id, owner) if payload.draft_id else None
            if draft and draft.order_key:
                user = authenticate(session, request)
                is_florist = user and user.role == "florist"
                order = get_order(session, draft.order_key, user)
                return order_data(session, order, show_contact=not is_florist, image_role="florist" if is_florist else "buyer")
            snapshot = quote_current(session, payload.bouquet, required=True)
            composition = snapshot_composition(snapshot)
            for image_id in image_ids:
                image = get_image(session, image_id, owner=owner)
                if snapshot_composition(image.snapshot) != composition:
                    raise HTTPException(422, "Изображение относится к другому составу. Выберите актуальный предпросмотр.")
            created = now()
            order = Order(
                key=secrets.token_urlsafe(32), number=secrets.token_hex(5).upper(), snapshot=snapshot,
                status="submitted", active_image=payload.image_id, images=image_ids, comment=payload.comment,
                created=created, history=[{"status": "submitted", "message": payload.comment, "at": created, "role": "buyer"}],
            )
            session.add(order)
            session.flush()
            gallery.set_publication(session, order.key, payload.publish_in_gallery)
            if draft:
                draft.order_key = order.key
            session.commit()
            return order_data(session, order)

    @app.get("/api/orders/{order_key}")
    def get(order_key: str, request: Request):
        with db() as session:
            user = authenticate(session, request)
            is_florist = user and user.role == "florist"
            return order_data(session, get_order(session, order_key, user), show_contact=not is_florist,
                              image_role="florist" if is_florist else "buyer")

    @app.get("/api/florist/orders")
    def florist_orders(request: Request):
        with db() as session:
            require_role(authenticate(session, request), "florist")
            return [order_data(session, order, False) for order in session.scalars(select(Order).order_by(Order.created.desc()).limit(100))]

    @app.get("/api/my-orders")
    def my_orders(request: Request):
        with db() as session:
            user = authenticate(session, request)
            require_role(user, "buyer")
            return [order_data(session, order, False) for order in session.scalars(select(Order).where(Order.owner == user.id).order_by(Order.created.desc()))]

    florist_actions = {
        "take": ({"submitted"}, "review"), "approve": ({"review", "changes"}, "approved"),
        "refuse": ({"review", "changes"}, "changes"), "propose": ({"review", "changes"}, "proposed"),
    }
    buyer_actions = {
        "accept": ({"proposed"}, "approved"), "request_new": ({"proposed", "changes"}, "review"),
        "resend": ({"changes"}, "review"), "checkout": ({"approved"}, "completed"),
        "claim": ({"completed"}, "completed"),
    }

    @app.post("/api/orders/{order_key}/action")
    def action(order_key: str, payload: OrderAction, request: Request, response: Response):
        owner = visitor(request, response)
        with db() as session:
            user = authenticate(session, request)
            order = get_order(session, order_key, user)
            action_name = payload.action
            florist_action = action_name in florist_actions
            allowed_status, status = (florist_actions if florist_action else buyer_actions)[action_name]
            if florist_action:
                require_role(user, "florist")
                if action_name != "take" and order.florist != user.id:
                    raise HTTPException(403, "Сначала возьмите заявку в работу.")
            elif user and user.role == "florist":
                raise HTTPException(403, "Это действие выполняет покупатель.")
            if order.status not in allowed_status:
                raise HTTPException(409, "Действие недоступно для текущего статуса. Обновите заявку.")

            changes = {"status": status, "version": order.version + 1}
            if action_name == "take":
                changes["florist"] = user.id
            if action_name in {"propose", "refuse"} and not payload.message:
                raise HTTPException(422, "Добавьте комментарий для покупателя.")
            if action_name in {"propose", "resend"} and payload.image_id:
                image = get_image(session, payload.image_id, owner=owner, order=order)
                if snapshot_composition(image.snapshot) != snapshot_composition(order.snapshot):
                    raise HTTPException(422, "Визуализация относится к другому составу.")
                changes["images"] = list(dict.fromkeys(order.images + [image.id]))
            if action_name == "propose":
                changes["proposal_image"] = payload.image_id
            if action_name == "resend":
                changes.update(active_image=payload.image_id, proposal_image=None)
                if "message" in payload.model_fields_set:
                    changes["comment"] = payload.message
            if action_name == "accept":
                changes.update(active_image=order.proposal_image, proposal_image=None)
            if action_name == "request_new":
                changes["proposal_image"] = None
            if action_name == "checkout":
                if not payload.contact or len(re.sub(r"\D", "", payload.contact.phone)) < 7:
                    raise HTTPException(422, "Заполните ФИО, телефон и адрес.")
                changes["contact"] = payload.contact.model_dump()
                if user and user.role == "buyer":
                    changes["owner"] = user.id
            if action_name == "claim":
                require_role(user, "buyer")
                if order.owner == user.id:
                    return order_data(session, order)
                if order.owner is not None:
                    raise HTTPException(409, "Этот заказ уже привязан к аккаунту.")
                changes["owner"] = user.id

            changes["history"] = order.history + [{
                "at": now(), "status": status, "action": action_name, "message": payload.message,
                "role": "florist" if florist_action else "buyer",
            }]
            result = session.execute(update(Order).where(Order.key == order_key, Order.version == order.version).values(**changes))
            if result.rowcount != 1:
                raise HTTPException(409, "Заявка изменилась. Обновите страницу.")
            if action_name == "checkout":
                for item in order.snapshot["items"]:
                    variant_id, quantity = item["id"], item["quantity"]
                    stock = session.execute(
                        update(FlowerStock).where(FlowerStock.id == variant_id, FlowerStock.quantity >= quantity)
                        .values(quantity=FlowerStock.quantity - quantity)
                    )
                    if stock.rowcount != 1:
                        current_stock = session.scalar(select(FlowerStock.quantity).where(FlowerStock.id == variant_id))
                        raise StockConflict(item, current_stock or 0)
            gallery.record_transition(session, order.key, action_name, changes.get("active_image", order.active_image), changes["history"][-1]["at"])
            session.commit()
            session.refresh(order)
            return order_data(session, order, show_contact=not florist_action, image_role="florist" if florist_action else "buyer")

    frontend = Path(os.getenv("FRONTEND_DIST", str(ROOT / "frontend" / "dist")))
    if (frontend / "index.html").is_file():
        app.mount("/assets", StaticFiles(directory=frontend / "assets"), name="assets")
        if (frontend / "media").is_dir():
            app.mount("/media", StaticFiles(directory=frontend / "media"), name="media")

        @app.get("/", include_in_schema=False)
        def site():
            return FileResponse(frontend / "index.html")

    return app
