"""Предпросмотр из серверного состава и локального атласа фотографий."""

import base64
from functools import lru_cache
from io import BytesIO
import json
from math import cos, floor, radians, sin
import os
from pathlib import Path

from PIL import Image, ImageColor, ImageDraw

FRONTEND = Path(__file__).resolve().parents[2] / "frontend"
TILE_SIZE = 362
SIDE = 480
RATIO = SIDE / 360


@lru_cache(maxsize=1)
def plant_atlas():
    """Использует те же координаты и фотографии, что и конструктор в браузере."""
    groups = json.loads((FRONTEND / "src" / "plantAtlas.json").read_text())
    media = Path(os.getenv("FRONTEND_DIST", FRONTEND / "dist")) / "media"
    if not (media / "flowers-a.webp").is_file():
        media = FRONTEND / "public" / "media"
    tiles = {}
    for suffix, group in zip("ab", groups):
        with Image.open(media / f"flowers-{suffix}.webp") as source:
            atlas = source.convert("RGBA")
            for index, (plant_id, bounds) in enumerate(group.items()):
                x, y = index % 4 * TILE_SIZE, index // 4 * TILE_SIZE
                tiles[plant_id] = (atlas.crop((x, y, x + TILE_SIZE, y + TILE_SIZE)), bounds)
    return tiles


def seed_for(text):
    seed = 5381
    for char in text:
        seed = (seed * 33 + ord(char)) & 0xFFFFFFFF
    return seed


def sample(seed):
    value = sin(seed * 19.537) * 53617.119
    return value - floor(value)


def plant_position(item, index, bounds):
    left, top, right, foot_x, foot_y, *_ = bounds
    key = f"{item['id']}-{index}"
    seed = seed_for(key)
    x = 180 + (sample(seed + 1) - .5) * 8
    y = 279 + (sample(seed + 2) - .5) * 5
    side = 1 if sample(seed_for(item["id"])) > .5 else -1
    fan = 12 + floor((index - 1) / 2) % 4 * 6 + sample(seed + 3) * 7
    rotation = (sample(seed + 3) - .5) * 39 if not index else side * (1 if index % 2 else -1) * fan
    length = (190 if not index else 155) + sample(seed + 4) * (40 if not index else 72)
    angle = radians(rotation)
    fitted = length / (foot_y - top)
    # Границы считаются до изменения пропорций. Узкий бутон остаётся внутри кадра.
    for dx in (left - foot_x, right - foot_x):
        for dy in (top - foot_y, 0):
            px, py = dx * cos(angle) - dy * sin(angle), dx * sin(angle) + dy * cos(angle)
            if px:
                fitted = min(fitted, ((339 if px > 0 else 21) - x) / px)
            if py:
                fitted = min(fitted, ((339 if py > 0 else 21) - y) / py)
    extension = fitted * (foot_y - top) * .30
    return (not item.get("is_greenery"), y - fitted * (foot_y - top) * cos(angle), key,
            x, y, rotation, fitted * .70, extension)


def paint_plant(canvas, tile, bounds, x, y, rotation, scale, extension):
    width = max(1, round(TILE_SIZE * scale * RATIO))
    plant = tile.resize((width, width), Image.Resampling.LANCZOS)
    foot_x, foot_y, stem_width, stem_color = bounds[3:]
    # Ось у среза одинакова для двух частей одного растения.
    layer = Image.new("RGBA", (SIDE * 2, SIDE * 2))
    center = SIDE
    stem_top = center - round(extension * RATIO)
    draw = ImageDraw.Draw(layer)
    draw.line((center, center, center, stem_top - max(1, round(8 * scale * RATIO))),
              fill=stem_color, width=max(2, round(stem_width * scale * RATIO)))
    layer.alpha_composite(plant, (center - round(foot_x * width / TILE_SIZE), stem_top - round(foot_y * width / TILE_SIZE)))
    layer = layer.rotate(-rotation, Image.Resampling.BICUBIC)
    canvas.alpha_composite(layer, (round(x * RATIO) - center, round(y * RATIO) - center))


def bouquet_reference(snapshot):
    canvas = Image.new("RGBA", (SIDE, SIDE), "#F6F8FA")
    draw = ImageDraw.Draw(canvas, "RGBA")
    wrap = snapshot["packaging"]
    ribbon = snapshot["ribbon"]

    def points(*coords):
        return [(round(x * RATIO), round(y * RATIO)) for x, y in coords]

    if wrap:
        fill = ImageColor.getrgb(wrap["hex"])
        draw.polygon(points((173, 298), (132, 250), (96, 207), (70, 154), (119, 145), (165, 159), (218, 134), (292, 147), (264, 217), (201, 298)),
                     fill=(*fill, 105 if wrap["kind"] == "clear" else 240))
    tiles = plant_atlas()
    placements = [(plant_position(item, index, tiles[item["id"]][1]), tiles[item["id"]])
                  for item in snapshot["items"] for index in range(item["quantity"])]
    for position, (tile, bounds) in sorted(placements, key=lambda row: row[0][:3]):
        paint_plant(canvas, tile, bounds, *position[3:])

    decorations = Image.new("RGBA", canvas.size)
    draw = ImageDraw.Draw(decorations)
    if wrap:
        opacity = 110 if wrap["kind"] == "clear" else 233
        draw.polygon(points((173, 301), (132, 251), (75, 158), (130, 176), (181, 222), (238, 195), (289, 153), (257, 223), (202, 301), (186, 305)), fill=(*fill, opacity))
        draw.polygon(points((185, 305), (218, 209), (289, 153), (257, 223), (202, 301)), fill=(255, 248, 231, 95))
    if ribbon:
        tie = ribbon["hex"]
        draw.line(points((166, 269), (199, 269)), fill=tie, width=8)
        if snapshot["style"] == "bow":
            draw.ellipse(points((147, 254), (183, 270)), fill=tie)
            draw.ellipse(points((184, 254), (220, 270)), fill=tie)
            draw.line(points((183, 267), (165, 292)), fill=tie, width=7)
            draw.line(points((185, 267), (204, 292)), fill=tie, width=7)
    canvas.alpha_composite(decorations)
    output = BytesIO()
    canvas.convert("RGB").save(output, "PNG")
    return "data:image/png;base64," + base64.b64encode(output.getvalue()).decode("ascii")
