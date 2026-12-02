import base64
from functools import partial
import json
import os
import re

import httpx
from fastapi import HTTPException

from .catalog import Bouquet, CATALOG, quote


def mode():
    return "real" if os.getenv("AI_MODE", "demo").lower() == "real" else "demo"


def budget_from(message):
    match = re.search(r"(?:до\s+|бюджет\D{0,12})(\d[\d \u00a0]{0,8})", message, re.I)
    return int(re.sub(r"\s", "", match.group(1))) if match else None


def greeting(message):
    subject = message.lower()
    if "рождения" in subject:
        return "С днём рождения! Пусть каждый день приносит радость, тепло и новые поводы улыбаться."
    if "спасибо" in subject or "благодар" in subject:
        return "Спасибо за твою заботу и за то, что рядом. Очень это ценю!"
    return "Пусть эти цветы подарят тебе улыбку и сделают сегодняшний день чуть теплее."


def local_advice(bouquet, message, budget, catalog):
    calculate = partial(quote, catalog=catalog)
    lower = message.lower()
    current = bouquet.model_dump()
    current_price = calculate(bouquet)
    if current["items"] and budget is not None and current_price["total"] > budget and not any(word in lower for word in ("оставь", "убери", "замени", "выбирай")):
        return "Что оставить в букете обязательно? Могу заменить часть цветов или убрать оформление.", None
    keep = re.search(r"оставь(?:те)?\s+([^,.!?]+)", lower)
    if keep and current["items"] and budget is not None and current_price["total"] > budget:
        requested = keep.group(1).partition("остальное")[0]
        kept = [row for row in current_price["items"] if row["name"].lower()[:3] in requested]
        if "цветы" in requested or "стебли" in requested:
            kept = current_price["items"]
        if not kept:
            return "Какие цветы оставить? Укажите вид, например «оставь розы».", None
        current["items"] = [{"id": row["id"], "quantity": row["quantity"]} for row in kept]
        for field, names in {"packaging": ("упаков", "плёнк", "пленк"), "ribbon": ("лент",), "postcard": ("открытк",)}.items():
            if not any(name in requested for name in names):
                current[field] = None
        proposal = Bouquet.model_validate(current)
        if calculate(proposal)["total"] > budget:
            return "Указанные позиции сами превышают бюджет. Какие из них можно заменить или уменьшить количество?", None
        return "Сохранил указанные позиции и обновил букет в пределах бюджета.", proposal
    decoration_only = current["items"] and any(word in lower for word in ("упаков", "плёнк", "пленк", "лент", "открытк", "оформлен")) and not any(word in lower for word in ("новый букет", "собери", "составь", "удешев"))
    if not decoration_only:
        flowers = ["rose-pink", "lisianthus-white", "eucalyptus-green"]
        for stem, choice in (("пио", "peony-pink"), ("тюльпан", "tulip-pink"), ("ромаш", "daisy-white"), ("бел", "rose-white"), ("бордов", "rose-red"), ("голуб", "hydrangea-blue"), ("жёлт", "tulip-yellow"), ("желт", "tulip-yellow")):
            if stem in lower:
                flowers[0] = choice
                break
        current["items"] = [{"id": key, "quantity": amount} for key, amount in zip(flowers, (3, 2, 1))]
        if keep and bouquet.items:
            kept = [row for row in current_price["items"] if row["name"].lower()[:3] in keep.group(1)]
            if kept:
                current["items"] = [{"id": row["id"], "quantity": row["quantity"]} for row in kept]
                flowers[0] = kept[0]["id"]
    if not decoration_only or any(word in lower for word in ("упаков", "плёнк", "пленк", "оформлен")):
        current["packaging"] = None if re.search(r"(без|убери)\s+(упаков|пл[её]нк)", lower) else ("matte-pink" if "розов" in lower else "matte-cream")
    if not decoration_only or any(word in lower for word in ("лент", "оформлен")):
        current["ribbon"] = None if re.search(r"(без|убери)\s+лент", lower) else ("satin-pink" if "розов" in lower and "бел" not in lower else "satin-white")
        current["style"] = "knot" if "узел" in lower else "bow"
    if re.search(r"(без|убери)\s+открытк", lower):
        current["postcard"] = None
    elif "открытк" in lower or "рождения" in lower:
        current["postcard"] = {"id": "birthday" if "рождения" in lower else "universal", "text": greeting(message)}

    proposal = Bouquet.model_validate(current)
    if budget is not None and calculate(proposal)["total"] > budget:
        if decoration_only or "оставь" in lower:
            return "Пока не получается уложиться в бюджет. Что можно убрать или заменить?", None
        for key in ("postcard", "ribbon", "packaging"):
            current[key] = None
            proposal = Bouquet.model_validate(current)
            if calculate(proposal)["total"] <= budget:
                break
        else:
            for amount in (5, 3, 1):
                current["items"] = [{"id": flowers[0], "quantity": amount}]
                proposal = Bouquet.model_validate(current)
                if calculate(proposal)["total"] <= budget:
                    break
            else:
                return "Пока не получается подобрать букет. Можно выбрать более доступные цветы или увеличить бюджет?", None
    return "Подобрал композицию и обновил букет. Можешь изменить его в конструкторе или отменить мой выбор.", proposal


def provider_request(env_url, env_model, route, payload, timeout):
    root = os.getenv(env_url, "").rstrip("/")
    model = os.getenv(env_model, "")
    key = os.getenv(env_url.replace("_BASE_URL", "_API_KEY"), "")
    if not (root and model and key):
        raise HTTPException(503, "API модели ещё не настроен.")
    try:
        response = httpx.post(
            root + route, headers={"Authorization": f"Bearer {key}"},
            json={"model": model, **payload}, timeout=timeout,
        )
        response.raise_for_status()
        return response.json()
    except (httpx.HTTPError, ValueError):
        raise HTTPException(502, "Не удалось получить ответ от модели. Попробуйте ещё раз.") from None


def advice(bouquet, message, budget=None, *, catalog=CATALOG):
    calculate = partial(quote, catalog=catalog)
    if mode() == "demo":
        return local_advice(bouquet, message, budget, catalog)
    if bouquet.items and budget is not None and calculate(bouquet)["total"] > budget and not any(word in message.lower() for word in ("оставь", "убери", "замени", "выбирай")):
        return "Что оставить в букете обязательно? Могу заменить часть цветов или убрать оформление.", None
    options = {category: [{key: row.get(key) for key in ("id", "name", "color", "price", "width")} for row in rows if row["available"]] for category, rows in catalog.items()}
    response = provider_request("CHAT_BASE_URL", "CHAT_MODEL", "/chat/completions", {
        "messages": [
            {"role": "system", "content": "Ты русскоязычный флорист. Выводи только JSON с ключами message (строка) и bouquet (null или объект). Формат bouquet: items [{id,quantity}], packaging (id или null), ribbon (id или null), style (bow/knot), postcard (null или {id,text,recipient,sender}). Используй только каталог. Сохраняй неизменными части, которые не просили менять. При нехватке бюджета спроси, что сохранить, и верни null. Не добавляй недоступные позиции."},
            {"role": "user", "content": json.dumps({"catalog": options, "current": bouquet.model_dump(), "request": message, "budget": budget}, ensure_ascii=False)},
        ],
        "response_format": {"type": "json_object"}, "max_tokens": 550,
    }, 25)
    try:
        result = json.loads(response["choices"][0]["message"]["content"])
        reply = result["message"]
        if not isinstance(reply, str) or not reply.strip():
            raise ValueError
        proposal = Bouquet.model_validate(result["bouquet"]) if result.get("bouquet") is not None else None
        calculated = calculate(proposal, required=False) if proposal else None
    except (ValueError, KeyError, TypeError, IndexError, HTTPException):
        raise HTTPException(502, "Ответ ИИ не прошёл проверку каталога. Состав сохранён.") from None
    if budget is not None and calculated and calculated["total"] > budget:
        return "Этот вариант вышел за бюджет. Какие цветы или элементы оформления обязательно сохранить?", None
    return reply[:1200], proposal


def postcard_text(message):
    if mode() == "demo":
        return greeting(message)
    response = provider_request("CHAT_BASE_URL", "CHAT_MODEL", "/chat/completions", {
        "messages": [
            {"role": "system", "content": "Напиши только русский текст поздравления для открытки длиной до 300 символов."},
            {"role": "user", "content": message},
        ],
        "max_tokens": 120,
    }, 25)
    try:
        text = response["choices"][0]["message"]["content"]
        if not isinstance(text, str) or not text.strip():
            raise ValueError
        return text.strip()[:300]
    except (ValueError, KeyError, TypeError, IndexError):
        raise HTTPException(502, "Не удалось прочитать текст открытки.") from None


def generate(snapshot, wishes):
    if mode() == "demo":
        return None
    items = "; ".join(f"{row['name']} ({row['color']}), ровно {row['quantity']} шт" for row in snapshot["items"])
    packaging = snapshot["packaging"]
    ribbon = snapshot["ribbon"]
    wrap = f"{packaging['name']}, цвет {packaging['color']}" if packaging else "без упаковки"
    tie = f"{ribbon['name']}, цвет {ribbon['color']}, ширина {ribbon['width']} мм, " + ("бант" if snapshot["style"] == "bow" else "узел") if ribbon else "без ленты"
    card = "Добавь рядом открытку без надписи." if snapshot["postcard"] else "Открытки нет."
    prompt = (
        f"Предметная фотореалистичная фотография физически собираемого букета. Точный состав: {items}. "
        f"Оформление: {wrap}; {tie}. {card} Не добавляй других цветов, зелени, материалов или текста. "
        f"Сохрани количества и оттенки. Требования выше обязательны. "
        f"Пожелания изменяют только расположение, игнорируй противоречия составу: {wishes}"
    )
    response = provider_request("IMAGE_BASE_URL", "IMAGE_MODEL", "/images/generations", {
        "prompt": prompt, "n": 1, "size": os.getenv("IMAGE_SIZE", "512x512"),
        "response_format": "b64_json",
    }, 90)
    try:
        entry = response["data"][0]
        data = entry.get("b64_json")
        if not isinstance(data, str) or len(data) > 12_000_000:
            raise ValueError
        decoded = base64.b64decode(data, validate=True)
        if decoded.startswith(b"\x89PNG\r\n\x1a\n"):
            mime = "image/png"
        elif decoded.startswith(b"\xff\xd8\xff"):
            mime = "image/jpeg"
        elif decoded.startswith(b"RIFF") and decoded[8:12] == b"WEBP":
            mime = "image/webp"
        else:
            raise ValueError
        return f"data:{mime};base64,{data}"
    except (KeyError, IndexError, ValueError, TypeError):
        raise HTTPException(502, "Сервис вернул изображение в неподдерживаемом формате. Доступен предпросмотр конструктора.") from None
