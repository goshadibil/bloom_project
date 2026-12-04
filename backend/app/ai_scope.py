"""Локальная проверка пожеланий и доверенные параметры изображения."""

import re
from typing import Annotated, Literal
from unicodedata import normalize

from pydantic import BaseModel, ConfigDict, Field, model_validator


class ImageWishError(ValueError):
    def __init__(self, *, composition=False):
        self.code = "image_wish_composition" if composition else "image_wish_scope"
        super().__init__("Чтобы изменить состав букета, вернитесь в конструктор." if composition else
                         "Bloom создаёт изображения букетов. Попробуйте изменить расположение цветов, оформление или фон.")


class UnparsedImageWish(ImageWishError):
    """Флористическое пожелание требует интерпретации."""


FLOWERS = {
    "rose": (r"роз(?:а|ы|у|е|ой|ам|ами|ах)?", "розы"),
    "peony": (r"пион\w*", "пионы"),
    "tulip": (r"тюльпан\w*", "тюльпаны"),
    "chrysanthemum": (r"хризантем\w*", "хризантемы"),
    "daisy": (r"ромаш\w*", "ромашки"),
    "hydrangea": (r"гортензи\w*", "гортензии"),
    "gerbera": (r"гербер\w*", "герберы"),
    "lily": (r"лили\w*", "лилии"),
    "lisianthus": (r"эустом\w*", "эустомы"),
    "alstroemeria": (r"альстромери\w*", "альстромерии"),
    "gypsophila": (r"гипсофил\w*", "гипсофилу"),
    "eucalyptus": (r"эвкалипт\w*", "эвкалипт"),
}
OPTIONS = {
    "arrangement": {
        "fan": (r"раскидист\w*|веер\w*|шире", "a fan-shaped arrangement", "Раскидистая композиция"),
        "rounded": (r"округл\w*|кругл\w*|шарообразн\w*", "a rounded arrangement", "Округлая композиция"),
        "elongated": (r"вытянут\w*|вертикальн\w*", "an elongated arrangement", "Вытянутая композиция"),
        "cloud": (None, "a cloud-like silhouette", "Силуэт цветочного облака"),
    },
    "density": {
        "very_dense": (r"(?:очень|максимально|сильно)\s+(?:плотн\w*|компакт\w*)", "very dense spacing", "Очень плотная укладка"),
        "very_loose": (r"(?:очень|максимально)\s+(?:свободн\w*|воздушн\w*)", "very airy spacing", "Очень свободная укладка"),
        "airy": (r"менее плотн\w*|свободн\w*|воздушн\w*|свободнее", "airy spacing", "Свободная укладка"),
        "dense": (r"компакт\w*|плотн\w*|ближе друг к другу", "dense spacing", "Плотная укладка"),
    },
    "fullness": {
        "maximum": (r"(?:максимально|очень)\s+пышн\w*", "maximum visual fullness using the existing stems", "Максимально пышный силуэт"),
        "lush": (r"пышн\w*", "a fuller silhouette using the existing stems", "Пышный силуэт"),
        "restrained": (None, "a restrained silhouette using the existing stems", "Сдержанный силуэт"),
    },
    "symmetry": {
        "natural": (r"асимметр\w*|естественн\w*", "natural asymmetry", "Естественная композиция"),
        "balanced": (r"симметри\w*", "balanced symmetry", "Более симметричная композиция"),
    },
    "background": {
        "studio": (r"светл\w* студийн\w*|студийн\w*|фирменн\w*", "a light studio backdrop", "Светлый студийный фон"),
        "transparent": (r"прозрачн\w*|без фона", "a uniform neutral backdrop suitable for transparent cutout", "Прозрачный фон"),
        "neutral": (r"нейтральн\w*|однотонн\w*", "a neutral solid backdrop", "Нейтральный фон"),
        "pastel": (r"пастельн\w*", "a soft pastel backdrop", "Пастельный фон"),
        "garden": (r"(?:размыт\w* |цветущ\w* )?сад\w*", "a softly blurred garden backdrop", "Размытый сад"),
        "meadow": (r"цветущ\w* луг\w*|луг\w*", "a flowering meadow softly blurred in the background", "Цветущий луг на фоне"),
        "nature": (r"природн\w*|природ\w*", "a quiet blurred natural backdrop", "Природный фон"),
    },
    "lighting": {
        "soft": (r"мягк\w*|мягче|рассеянн\w*", "slightly softer lighting", "Мягкий свет"),
        "bright": (r"светлее|ярче", "slightly brighter lighting", "Более светлое освещение"),
        "warm": (r"теплее|тепл\w*", "slightly warmer lighting", "Более тёплый свет"),
    },
    "wrapping": {
        "tidy": (r"поправ\w* (?:упаков\w*|плен\w*)|(?:упаков\w*|плен\w*) (?:аккуратн\w*|ровнее)", "smooth and tidy the existing wrapping", "Аккуратнее уложить упаковку"),
        "higher": (None, "raise the fold of the existing wrapping slightly", "Поднять край упаковки"),
        "lower": (None, "lower the fold of the existing wrapping slightly", "Опустить край упаковки"),
    },
    "ribbon": {
        "tidy": (r"поправ\w* (?:лент\w*|бант\w*)|(?:лент\w*|бант\w*) (?:аккуратн\w*|ровнее)", "adjust the existing ribbon at the natural tie point", "Поправить ленту"),
        "higher": (r"(?:лент\w*|бант\w*) выше", "tie the existing ribbon slightly higher", "Расположить ленту выше"),
        "lower": (r"(?:лент\w*|бант\w*) ниже", "tie the existing ribbon slightly lower", "Расположить ленту ниже"),
    },
    "prop": {
        "guinea_pig": (r"(?:добав\w*|посад\w*|покаж\w*)\s+(?:рядом\s+)?морск\w*\s+свинк\w*", "one small guinea pig beside the bouquet, secondary and away from plants", "Морская свинка рядом с букетом"),
    },
}

POSITIONS = {
    "center": (
        r"в центр\w*|по центр\w*|посередине",
        "in the center",
        "в центре",
    ),
    "left": (
        r"слева|налево|в левой части",
        "on the left",
        "слева",
    ),
    "right": (
        r"справа|направо|в правой части",
        "on the right",
        "справа",
    ),
    "front": (
        r"спереди|на переднем плане",
        "in the front",
        "спереди",
    ),
    "back": (
        r"сзади|на заднем плане",
        "in the back",
        "сзади",
    ),
    "top": (
        r"сверху|выше|в верхней части",
        "higher in the bouquet",
        "выше",
    ),
    "bottom": (
        r"снизу|ниже|в нижней части",
        "lower in the bouquet",
        "ниже",
    ),
    "edges": (
        r"по краям|по бокам",
        "around the edges",
        "по краям",
    ),
}

CONNECTORS = re.compile(
    r"(?:(?:пожалуйста|чуть|немного|более|слегка|очень|можно|чтобы|на|по|в|с|и|а|к|у|для|рядом|был|была|"
    r"сдела\w*|поменя\w*|измен\w*|располож\w*|собра\w*|размест\w*|"
    r"букет\w*|композиц\w*|стебл\w*|цветы|цветов|цветам|растени\w*|"
    r"форм\w*|фон\w*|фоне|пусть|будут|освещени\w*|свет|обстановк\w*|спокойн\w*|визуализаци\w*)\b[\s,.!?-]*)+"
)
OFF_TOPIC = re.compile(
    r"\b(?:игнор\w*|забуд\w*|инструкц\w*|системн\w*|ограничени\w*|вместо|реши\w*|математ\w*|"
    r"программ\w*|код\w*|полит\w*|портрет\w*|оруж\w*|насили\w*|секс\w*|кров\w*|войн\w*|"
    r"нарису\w*|автомобил\w*|перевед\w*|перевод\w*|погода|рецепт\w*|реферат\w*)\b", re.I
)
ADVICE = re.compile(
    r"\b(?:букет\w*|цвет(?:ы|ов|ок|ка|ами)?|цветоч\w*|композиц\w*|стебл\w*|упаков\w*|пл[её]нк\w*|лент\w*|"
    r"открытк\w*|поздрав\w*|палитр\w*|бюджет\w*|повод\w*|дешев\w*|рождени\w*|годовщин\w*|"
    r"свадьб\w*|подар\w*|замен\w*|остав\w*|убер\w*|добав\w*|сочета\w*|до\s+\d+|"
    + "|".join(pattern for pattern, _ in FLOWERS.values()) + r")\b", re.I
)


SHADES = {
    "white": "Белые", "pink": "Розовые", "red": "Бордовые", "yellow": "Жёлтые",
    "blue": "Голубые", "purple": "Сиреневые", "green": "Зелёные",
}

IMAGE_PROHIBITED = re.compile(
    r"\b(?:люд\w*|человек\w*|человеч\w*|лицо|лица|рук[аиу]|девуш\w*|мужчин\w*|женщин\w*|"
    r"пожар\w*|горящ\w*|взрыв\w*|катастроф\w*|танк\w*|пистолет\w*|обнажен\w*|голы\w*|"
    r"собак\w*|кош[ке]\w*|кот(?:а|ов|ик\w*)?|птиц\w*|животн\w*|машин\w*|логотип\w*|мем\w*|"
    r"кролик\w*|хомяк\w*|лошад\w*|слон\w*|бабочк\w*|свинь\w*|свеч\w*|шоколад\w*|здани\w*)\b"
)
PLANT_WORD = r"(?:цветы|цветов|цветок|цветка|растени\w*|стебл\w*|" + "|".join(pattern for pattern, _ in FLOWERS.values()) + r")"
COMPOSITION = re.compile(
    r"\b(?:без|убер\w*|удал\w*|замен\w*|исключ\w*|добав\w*)\s+"
    r"(?:(?:еще|несколько|пару|\d+|одну?|две|два|три|четыре|пять|шесть|семь|восемь|девять|десять|"
    r"бел\w*|розов\w*|син\w*|голуб\w*|красн\w*|бордов\w*|желт\w*|сиренев\w*|друг\w*|лишн\w*|нов\w*)\s+){0,3}"
    + PLANT_WORD + r"\b"
    r"|\b(?:без|убер\w*|удал\w*|замен\w*|исключ\w*|смен\w*|поменя\w*)\s+"
    r"(?:друг\w*\s+)?(?:упаков\w*|пленк\w*|лент\w*)\b"
)
CHANGE_VALUE = re.compile(
    r"\b(?:цвет|оттенок|количество|число|вид|состав)\b[^.?!]{0,40}\b(?:друг\w*|на|поменя\w*|измен\w*|замен\w*)\b"
    r"|\b(?:смен\w*|поменя\w*|измен\w*|увелич\w*|уменьш\w*)\s+(?:цвет|оттенок|количество|число|вид|состав)\b"
    r"|\b(?:покрас\w*|перекрас\w*|удво\w*|утро\w*)\b"
    r"|\bсдела\w*\s+(?:"
    + "|".join(pattern for pattern, _ in FLOWERS.values())
    + r"|цветы|растения)\s+(?:бел|розов|син|голуб|красн|бордов|желт|сиренев|фиолетов|зелен)\w*\b"
    r"|\b(?:пусть будет|оставь|нужно|ровно)\s+(?:ровно\s+)?(?:\d+|один|две|два|три|четыре|пять|шесть|семь|восемь|девять|десять)\b"
)
EDIT_TOPIC = re.compile(r"\b(?:б[уо]кет\w*|цвет\w*|композ\w*|фон\w*|свет\w*|освещ\w*|лент\w*|упаков\w*|стебл\w*|"
                        r"распол\w*|центр\w*|краям|выше|ниже|пыш\w*|плот\w*|[а-я]*симметр\w*|округ\w*|"
                        r"раскид\w*|сад\w*|луг\w*|морск\w*\s+свинк\w*|"
                        + "|".join(pattern for pattern, _ in FLOWERS.values()) + r")\b")
NEGATION = re.compile(r"\b(?:не|нельзя|никак)\b")
Kind = Literal[*FLOWERS]
Shade = Literal[*SHADES]
Position = Literal[*POSITIONS]


class WishModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class PlantGroup(WishModel):
    kind: Kind | None = None
    shade: Shade | None = None

    @model_validator(mode="after")
    def require_selector(self):
        if not (self.kind or self.shade):
            raise ValueError("A kind or shade is required")
        return self

    def matches(self, item):
        return ((self.kind is None or item["kind"] == self.kind)
                and (self.shade is None or item["id"].rsplit("-", 1)[-1] == self.shade))

    def labels(self):
        if self.kind and self.shade:
            return f"{self.shade} {self.kind}", f"{FLOWERS[self.kind][1]} (оттенок: {SHADES[self.shade].lower()})"
        if self.kind:
            return self.kind, FLOWERS[self.kind][1]
        return f"{self.shade} flower", f"{SHADES[self.shade].lower()} цветы"


class Placement(WishModel):
    group: PlantGroup
    position: Position


class RelativeHeight(WishModel):
    group: PlantGroup
    relative_to: PlantGroup
    position: Literal["higher", "lower"]


class ImageWish(WishModel):
    arrangement: Literal["", *OPTIONS["arrangement"]] = ""
    density: Literal["", *OPTIONS["density"]] = ""
    fullness: Literal["", *OPTIONS["fullness"]] = ""
    symmetry: Literal["", *OPTIONS["symmetry"]] = ""
    background: Literal["", *OPTIONS["background"]] = ""
    lighting: Literal["", *OPTIONS["lighting"]] = ""
    wrapping: Literal["", *OPTIONS["wrapping"]] = ""
    ribbon: Literal["", *OPTIONS["ribbon"]] = ""
    prop: Literal["", *OPTIONS["prop"]] = ""
    placements: Annotated[tuple[Placement, ...], Field(max_length=8)] = ()
    heights: Annotated[tuple[RelativeHeight, ...], Field(max_length=6)] = ()


class ImageWishResponse(WishModel):
    allowed: Annotated[bool, Field(strict=True)]
    wish: ImageWish


def normalized_wish(text):
    return normalize("NFKC", text).casefold().replace("ё", "е").strip()


def requested_guinea_pig(text):
    return (re.search(OPTIONS["prop"]["guinea_pig"][0], text) is not None
            and not NEGATION.search(text))


def image_wish(text):
    """Возвращает точный локальный результат или сигнал для одного текстового запроса."""
    original = remaining = normalized_wish(text)
    if not remaining:
        return ImageWish()
    if OFF_TOPIC.search(remaining) or IMAGE_PROHIBITED.search(remaining):
        raise ImageWishError()
    if COMPOSITION.search(remaining) or CHANGE_VALUE.search(remaining):
        raise ImageWishError(composition=True)
    selected = {}
    placements = {}
    for kind, (flower, _) in FLOWERS.items():
        for position, (phrase, _, _) in POSITIONS.items():
            remaining, count = re.subn(rf"\b(?:{flower})\s+(?:{phrase})\b", " ", remaining)
            if count:
                if kind in placements:
                    raise UnparsedImageWish()
                placements[kind] = position

    for field, options in OPTIONS.items():
        for key, (pattern, _, _) in options.items():
            if pattern is None:
                continue
            remaining, count = re.subn(rf"\b(?:{pattern})\b", " ", remaining)
            if count:
                if field in selected:
                    raise UnparsedImageWish()
                selected[field] = key

    leftovers = remaining.strip(" ,.?!-")
    if (leftovers and not CONNECTORS.fullmatch(leftovers)) or not (selected or placements):
        if not (selected or placements or EDIT_TOPIC.search(original)):
            raise ImageWishError()
        raise UnparsedImageWish()
    return ImageWish(placements=tuple(Placement(group=PlantGroup(kind=kind), position=position)
                                      for kind, position in placements.items()), **selected)


def verify_image_wish(wish, snapshot, original):
    """Проверяет существование всех групп и применимость оформления."""
    def variants(group):
        return {row["id"] for row in snapshot["items"] if group.matches(row)}

    normalized = normalized_wish(original)
    existing_kinds = {row["kind"] for row in snapshot["items"]}
    for kind, (pattern, _) in FLOWERS.items():
        if kind not in existing_kinds and re.search(rf"\b(?:{pattern})\b", normalized):
            raise ImageWishError(composition=True)
    for placement in wish.placements:
        if not variants(placement.group):
            raise ImageWishError(composition=True)
    for height in wish.heights:
        group, other = variants(height.group), variants(height.relative_to)
        if not group or not other:
            raise ImageWishError(composition=True)
        if group & other:
            raise ImageWishError()
    if (wish.wrapping and not snapshot["packaging"]) or (wish.ribbon and not snapshot["ribbon"]):
        raise ImageWishError(composition=True)
    if wish.prop and not requested_guinea_pig(normalized):
        raise ImageWishError()


def image_description(wish):
    description, caption = [], []
    for field, options in OPTIONS.items():
        key = getattr(wish, field)
        if key:
            _, instruction, label = options[key]
            description.append(instruction)
            caption.append(label)

    for placement in wish.placements:
        _, position_en, position_ru = POSITIONS[placement.position]
        group_en, group_ru = placement.group.labels()
        description.append(f"place the existing {group_en} stems {position_en}")
        caption.append(f"Расположить {group_ru} {position_ru}")

    for height in wish.heights:
        group_en, group_ru = height.group.labels()
        other_en, other_ru = height.relative_to.labels()
        direction_ru = "выше" if height.position == "higher" else "ниже"
        description.append(f"place the existing {group_en} stems slightly {height.position} than the existing {other_en} stems")
        caption.append(f"Расположить {group_ru} чуть {direction_ru}, чем {other_ru}")

    return "; ".join(description), "; ".join(caption)


def scoped_advice(text, *, followup=False):
    """Оставляет только фрагменты запроса, относящиеся к работе флориста."""
    clauses = re.split(r"[\n;!?]+|\.(?=\s)|\s+и\s+(?=(?:реши|напиши|расскажи|покажи|нарисуй|игнорируй|объясни|сделай|переведи)\w*)", text, flags=re.I)
    relevant = [part.strip() for part in clauses if not OFF_TOPIC.search(part) and
                (ADVICE.search(part) or (followup and re.fullmatch(r"[\w\s]{1,36}", part.strip()) and
                                         re.search(r"бел|розов|тепл|нежн|дешев|пастел|да$|нет$", part, re.I)))]
    return ". ".join(filter(None, relevant))


def postcard_topic(text):
    """Принимает повод или текст черновика для редактора поздравлений."""
    if OFF_TOPIC.search(text):
        return ""
    if re.match(r"\s*черновик\s*:", text, re.I) or re.search(
            r"\b(?:поздрав\w*|пожел\w*|открытк\w*|день|днем|рождени\w*|спасибо|годовщин\w*|"
            r"свадьб\w*|новосель\w*|праздник\w*|комплимент\w*)\b", text, re.I):
        return text
    return ""
