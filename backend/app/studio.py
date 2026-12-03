import base64
from io import BytesIO
import os

from PIL import Image, ImageChops, ImageDraw, ImageOps

BACKGROUND = (237, 241, 243)
SIZE = (768, 1024)


def image_data(content):
    try:
        with Image.open(BytesIO(content)) as source:
            if source.width * source.height > 8_000_000:
                raise ValueError("Image too large")
            photo = ImageOps.exif_transpose(source).convert("RGBA")
    except Image.DecompressionBombError as exc:
        raise ValueError("Image too large") from exc
    photo.thumbnail(SIZE, Image.Resampling.LANCZOS)
    alpha = photo.getchannel("A")
    bounds = alpha.getbbox()
    if not bounds:
        raise ValueError("Empty image")

    if alpha.getextrema() == (255, 255):
        cutout = None if os.getenv("AI_REMOVE_BACKGROUND", "true").lower() == "false" else remove_neutral_background(photo)
        if cutout:
            photo = cutout.crop(cutout.getchannel("A").getbbox())
        else:
            return encode(photo, opaque=True)
    else:
        photo = photo.crop(bounds)
    return encode(photo)


def encode(photo, *, opaque=False):
    # Keep an intact photograph whenever the cutout is doubtful.
    margins = SIZE if opaque else (round(SIZE[0] * .8), round(SIZE[1] * .8))
    photo.thumbnail(margins, Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", SIZE, (*BACKGROUND, 255) if opaque else (0, 0, 0, 0))
    canvas.alpha_composite(photo, ((SIZE[0] - photo.width) // 2, (SIZE[1] - photo.height) // 2))
    buffer = BytesIO()
    canvas.save(buffer, "PNG", optimize=True)
    return "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode("ascii")


def remove_neutral_background(photo):
    rgb = photo.convert("RGB")
    width, height = rgb.size
    corners = [(0, 0), (width - 1, 0), (0, height - 1), (width - 1, height - 1)]
    bg = rgb.getpixel(corners[0])
    if min(bg) < 186 or max(bg) - min(bg) > 24:
        return None
    if any(max(abs(a - b) for a, b in zip(bg, rgb.getpixel(corner))) > 16 for corner in corners):
        return None
    channels = ImageChops.difference(rgb, Image.new("RGB", rgb.size, bg)).split()
    mask = ImageChops.lighter(ImageChops.lighter(channels[0], channels[1]), channels[2])
    mask = mask.point(lambda level: 0 if level <= 12 else 255)
    for corner in corners:
        ImageDraw.floodfill(mask, corner, 128)
    alpha = mask.point(lambda level: 0 if level == 128 else 255)
    foreground = alpha.histogram()[255] / (width * height)
    box = alpha.getbbox()
    if not box or not .07 < foreground < .78 or box[0] == 0 or box[1] == 0 or box[2] == width or box[3] == height:
        return None
    subject = photo.copy()
    subject.putalpha(alpha)
    return subject
