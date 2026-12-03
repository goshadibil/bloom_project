from typing import Annotated, Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator

FLOWERS = [
    ("rose", "Роза", 240, [("pink", "Розовый", "#cf7f93"), ("white", "Белый", "#f6e8d9"), ("red", "Бордовый", "#943b4b")]),
    ("peony", "Пион", 380, [("pink", "Розовый", "#eaa4af"), ("white", "Белый", "#f7e8d9")]),
    ("tulip", "Тюльпан", 140, [("pink", "Розовый", "#d97695"), ("yellow", "Жёлтый", "#e2af45")]),
    ("chrysanthemum", "Хризантема", 190, [("white", "Белый", "#f2dfb6"), ("yellow", "Жёлтый", "#dfa640")]),
    ("daisy", "Ромашка", 110, [("white", "Белый", "#f5ede1")]),
    ("hydrangea", "Гортензия", 490, [("blue", "Голубой", "#92a9cb"), ("pink", "Розовый", "#c891b2")]),
    ("gerbera", "Гербера", 160, [("pink", "Розовый", "#e2808e"), ("yellow", "Жёлтый", "#e6a543")]),
    ("lily", "Лилия", 310, [("white", "Белый", "#f7e0ca"), ("pink", "Розовый", "#dc9a9f")]),
    ("lisianthus", "Эустома", 210, [("white", "Белый", "#f5e8d5"), ("purple", "Сиреневый", "#a48abb")]),
    ("alstroemeria", "Альстромерия", 145, [("pink", "Розовый", "#d57b91"), ("yellow", "Жёлтый", "#e4b45c")]),
    ("gypsophila", "Гипсофила", 130, [("white", "Белый", "#f5ebdd")]),
    ("eucalyptus", "Эвкалипт", 150, [("green", "Зелёный", "#779081")]),
]

POSTCARD_COLORS = {
    "white": "#FFFFFF", "light-blue": "#DFF1F7", "cream": "#FFF3D9",
    "pink": "#F8E1EA", "turquoise": "#39BCD2", "orange": "#E98248",
}
LEGACY_POSTCARDS = {"minimal", "floral", "celebration", "birthday", "thanks"}


def variant(kind, name, price, color_id, color, hex_code, **details):
    return {"id": f"{kind}-{color_id}", "kind": kind, "name": name, "price": price, "color": color, "hex": hex_code, "available": True, **details}


CATALOG = {
    "flowers": [variant(kind, name, price, *color, is_greenery=kind == "eucalyptus") for kind, name, price, colors in FLOWERS for color in colors],
    "packaging": [
        variant("clear", "Прозрачная плёнка", 90, "neutral", "Прозрачный", "#d9e3de"),
        variant("matte", "Матовая плёнка", 120, "cream", "Кремовый", "#e1cbb0"),
        variant("matte", "Матовая плёнка", 120, "pink", "Розовый", "#e3a8b6"),
        variant("translucent", "Полупрозрачная плёнка", 140, "white", "Белый", "#efebdf"),
        variant("kraft", "Крафтовая бумага", 130, "brown", "Бежевый", "#bc966b"),
        variant("paper", "Флористическая бумага", 160, "green", "Зелёный", "#9baa86"),
        variant("paper", "Флористическая бумага", 160, "black", "Чёрный", "#403e3a"),
        variant("layered", "Многослойная упаковка", 220, "bordeaux", "Бордовый", "#995665"),
        variant("layered", "Многослойная упаковка", 220, "blue", "Голубой", "#a6bbc9"),
    ],
    "ribbons": [
        variant("satin", "Атласная лента", 0, "white", "Белый", "#f8eedc", width=25),
        variant("satin", "Атласная лента", 0, "pink", "Розовый", "#c47087", width=40),
        variant("matte", "Матовая лента", 0, "green", "Зелёный", "#69826c", width=20),
        variant("organza", "Органза", 0, "pink", "Розовый", "#e6a2b8", width=30),
        variant("fabric", "Тканевая лента", 0, "cream", "Кремовый", "#d4b69c", width=30),
        variant("jute", "Джутовая бечёвка", 0, "brown", "Бежевый", "#a37b53", width=5),
    ],
    "postcards": [
        {"id": "universal", "kind": "universal", "name": "Универсальная открытка", "price": 0, "hex": POSTCARD_COLORS["white"], "available": True},
    ],
}
Identifier = Annotated[str, Field(min_length=1, max_length=50)]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Stem(Input):
    id: Identifier
    quantity: Annotated[int, Field(strict=True, ge=1, le=51)]


class Postcard(Input):
    id: Identifier = "universal"
    text: Annotated[str, Field(max_length=300)] = ""
    color: Literal["white", "light-blue", "cream", "pink", "turquoise", "orange"] = "white"
    design: Literal["plain", "floral", "line"] = "plain"
    recipient: Annotated[str, Field(max_length=70, exclude=True)] = ""
    sender: Annotated[str, Field(max_length=70, exclude=True)] = ""

    @field_validator("id")
    @classmethod
    def legacy_id(cls, value):
        return "universal" if value in LEGACY_POSTCARDS else value


class Bouquet(Input):
    items: Annotated[list[Stem], Field(max_length=51)] = Field(default_factory=list)
    packaging: Identifier | None = None
    ribbon: Identifier | None = None
    style: Literal["bow", "knot"] = "bow"
    postcard: Postcard | None = None


class StockConflict(HTTPException):
    def __init__(self, item, stock):
        super().__init__(409, f"Недостаточно стеблей «{item['name']} ({item['color'].lower()})». В наличии — {stock}.")


def snapshot_composition(snapshot):
    postcard = snapshot["postcard"]
    card = None
    if postcard:
        card = tuple(postcard.get(key) for key in ("id", "text", "color", "design"))
    return (
        tuple(sorted((item["id"], item["quantity"]) for item in snapshot["items"])),
        snapshot["packaging"]["id"] if snapshot["packaging"] else None,
        snapshot["ribbon"]["id"] if snapshot["ribbon"] else None,
        snapshot["style"],
        card,
    )


def quote(bouquet: Bouquet, required=False, *, catalog=CATALOG):
    items = sorted(bouquet.items, key=lambda item: item.id)
    count = sum(item.quantity for item in items)
    if count > 51 or len({item.id for item in items}) != len(items) or (required and not count):
        raise HTTPException(422, "Добавьте от 1 до 51 стебля без повторяющихся вариантов.")

    def available(category, item_id, quantity=None):
        if item_id is None:
            return None
        item = next((entry for entry in catalog[category] if entry["id"] == item_id), None)
        if item and quantity is not None and "stock" in item and item["stock"] < quantity:
            raise StockConflict(item, item["stock"])
        if item is None or not item["available"]:
            raise HTTPException(422, "Выбранный вариант отсутствует в каталоге.")
        return item

    rows = []
    for stem in items:
        row = {**available("flowers", stem.id, stem.quantity), "quantity": stem.quantity}
        row.pop("stock", None)
        rows.append(row)
    packaging = available("packaging", bouquet.packaging)
    ribbon = available("ribbons", bouquet.ribbon)
    postcard = available("postcards", bouquet.postcard.id if bouquet.postcard else None)
    if postcard:
        postcard = {**postcard, **bouquet.postcard.model_dump(), "hex": POSTCARD_COLORS[bouquet.postcard.color]}
    prices = {
        "flowers": sum(row["price"] * row["quantity"] for row in rows),
        "packaging": packaging["price"] if packaging else 0,
        "ribbon": ribbon["price"] if ribbon else 0,
        "postcard": postcard["price"] if postcard else 0,
    }
    return {
        "items": rows, "packaging": packaging, "ribbon": ribbon, "style": bouquet.style, "postcard": postcard,
        "count": count, "prices": prices, "total": sum(prices.values()),
    }
