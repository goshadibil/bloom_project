"""Локальная проверка пожеланий и доверенные параметры изображения."""

from dataclasses import dataclass
import re
from unicodedata import normalize


class ImageWishError(ValueError):
    def __init__(self, *, composition=False):
        self.code = "image_wish_composition" if composition else "image_wish_scope"
        super().__init__("Чтобы изменить состав букета, вернитесь в конструктор." if composition else
                         "Bloom создаёт изображения букетов. Попробуйте изменить расположение цветов, оформление или фон.")


@dataclass(frozen=True)
class ImageWish:
    arrangement: str = ""
    symmetry: str = ""
    background: str = ""
    lighting: str = ""
    placements: tuple[tuple[str, str], ...] = ()
    decoration: str = ""
    prop: str = ""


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
        "very_dense": (
            r"(?:очень|максимально|сильно)\s+(?:плотн\w*|компакт\w*)",
            "a very dense arrangement with minimal gaps between flowers",
            "Очень плотная композиция",
        ),
        "very_loose": (
            r"(?:очень|максимально)\s+(?:свободн\w*|воздушн\w*)",
            "a very airy arrangement with generous spacing",
            "Очень воздушная композиция",
        ),
        "compact": (
            r"компакт\w*|плотн\w*|плотнее|ближе друг к другу",
            "a compact dense arrangement",
            "Плотная композиция",
        ),
        "fan": (
            r"раскидист\w*|свободн\w*|веер\w*|воздушн\w*|"
            r"пышн\w*|пышнее|шире|менее плотн\w*",
            "a loose lush fan-shaped arrangement",
            "Раскидистая композиция",
        ),
        "rounded": (
            r"округл\w*|кругл\w*|шарообразн\w*",
            "a rounded arrangement",
            "Округлая композиция",
        ),
        "elongated": (
            r"вытянут\w*|вертикальн\w*",
            "an elongated arrangement",
            "Вытянутая композиция",
        ),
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
        "garden": (r"размыт\w* сад\w*|сад\w*", "a softly blurred garden backdrop", "Размытый сад"),
        "meadow": (r"цветущ\w* луг\w*|луг\w*", "a flowering meadow softly blurred in the background", "Цветущий луг на фоне"),
        "nature": (r"природн\w*|природ\w*", "a quiet blurred natural backdrop", "Природный фон"),
    },
    "lighting": {
        "soft": (r"мягк\w*|мягче|рассеянн\w*", "slightly softer lighting", "Мягкий свет"),
        "bright": (r"светлее|ярче", "slightly brighter lighting", "Более светлое освещение"),
        "warm": (r"теплее|тепл\w*", "slightly warmer lighting", "Более тёплый свет"),
    },
    "decoration": {
        "wrap": (r"поправ\w* (?:упаков\w*|плен\w*)|(?:упаков\w*|плен\w*) (?:аккуратн\w*|ровнее)", "smooth and tidy the existing wrapping", "Аккуратнее уложить упаковку"),
        "ribbon": (r"поправ\w* (?:лент\w*|бант\w*)|(?:лент\w*|бант\w*) (?:выше|ниже|аккуратн\w*|ровнее)", "adjust the placement of the existing ribbon at the natural tie point", "Поправить расположение ленты"),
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
    r"форм\w*|фон\w*|освещени\w*|свет|обстановк\w*|спокойн\w*|визуализаци\w*)\b[\s,.!?-]*)+"
)
COMPOSITION = re.compile(
    r"\b(?:удал\w*|убер\w*|замен\w*|добав\w*|увелич\w*|уменьш\w*|смен\w*|поменя\w*|измен\w*)\b"
    r"[^.?!]{0,80}\b(?:цвет(?:ы|ов|ок)?|стебл\w*|количеств\w*|состав\w*|упаков\w*|плен\w*|лент\w*|"
    + "|".join(pattern for pattern, _ in FLOWERS.values()) + r")\b"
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


def image_wish(text):
    """Проверяет пожелания и извлекает разрешённые параметры."""

    remaining = normalize("NFKC", text)
    remaining = remaining.casefold().replace("ё", "е").strip()

    if not remaining:
        return ImageWish()

    selected = {}
    placements = []

    # Сначала извлекаем расположение отдельных видов цветов.
    for kind, (flower_pattern, _) in FLOWERS.items():
        for position, (position_pattern, _, _) in POSITIONS.items():

            pattern = (
                rf"\b(?:{flower_pattern})"
                rf"\s+(?:{position_pattern})\b"
            )

            remaining, count = re.subn(
                pattern, " ", remaining
            )

            if count:
                placements.append((kind, position))

    # Проверяем противоречивое расположение одного вида цветов.
    flower_positions = {}

    for kind, position in placements:
        previous = flower_positions.get(kind)

        if previous is not None and previous != position:
            raise ImageWishError()

        flower_positions[kind] = position

    # Извлекаем остальные разрешённые пожелания.
    fields = (
        "prop",
        "decoration",
        "background",
        "arrangement",
        "symmetry",
        "lighting",
    )

    for field in fields:
        for key, (pattern, _, _) in OPTIONS[field].items():

            remaining, count = re.subn(
                rf"\b(?:{pattern})\b",
                " ",
                remaining,
            )

            if count:
                if field in selected:
                    raise ImageWishError()

                selected[field] = key

    # Запрещаем изменение фактического состава заказа.
    if COMPOSITION.search(remaining):
        raise ImageWishError(composition=True)

    # Проверяем, что не осталось неизвестных инструкций.
    leftovers = remaining.strip(" ,.?!-")

    if leftovers and not CONNECTORS.fullmatch(leftovers):
        raise ImageWishError()

    if not selected and not placements:
        raise ImageWishError()

    return ImageWish(
        placements=tuple(dict.fromkeys(placements)),
        **selected,
    )


def image_description(wish):
    description = []
    caption = []

    for field in OPTIONS:
        key = getattr(wish, field)

        if key:
            _, instruction, label = OPTIONS[field][key]

            description.append(instruction)
            caption.append(label)

    for flower, position in wish.placements:
        _, position_en, position_ru = POSITIONS[position]
        flower_ru = FLOWERS[flower][1]

        description.append(
            f"place the existing {flower} stems {position_en}"
        )

        caption.append(
            f"Расположить {flower_ru} {position_ru}"
        )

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
