"""Подготовка одного учебного заказа для защиты без вызова Polza.ai."""

import asyncio
import os
from pathlib import Path
from uuid import UUID

import httpx
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from .db import DraftSubmission, GalleryGeneration, Generation
from .main import create_app, token_hash
from .studio import image_data


BOUQUET = {
    "items": [{"id": "rose-pink", "quantity": 5}, {"id": "peony-white", "quantity": 4},
              {"id": "eucalyptus-green", "quantity": 1}],
    "packaging": "matte-cream", "ribbon": "satin-white",
    "postcard": {"color": "cream", "design": "floral", "text": "Желаю радости и вдохновения!"},
}
WISHES = "Расположить цветы компактнее"


async def prepare_order(database_url, asset, email, password):
    """Проводит синтетический заказ через существующие маршруты согласования."""
    if os.getenv("AI_MODE") != "demo":
        raise RuntimeError("Запускайте подготовку учебного заказа с AI_MODE=demo.")
    guest_token = token_hash("bloom-defense-browser:" + password)
    owner = token_hash(guest_token)
    draft_id = str(UUID(hex=token_hash("bloom-defense-draft:" + password)[:32]))
    endpoint = "https://defense.example.test"
    app = create_app(database_url)
    transport = httpx.ASGITransport(app=app)
    engine = create_engine(database_url)
    try:
        async with httpx.AsyncClient(transport=transport, base_url=endpoint, cookies={"bloom_draft": guest_token}) as buyer, \
                httpx.AsyncClient(transport=transport, base_url=endpoint) as florist:
            with Session(engine) as session:
                draft = session.get(DraftSubmission, draft_id)
                order_key = draft.order_key if draft else None
                existing = session.scalar(select(Generation).where(Generation.owner == owner, Generation.wishes == WISHES))
                image_id = existing.id if existing else None

            if not order_key:
                if not image_id:
                    result = await buyer.post("/api/generate", json={"bouquet": BOUQUET, "wishes": WISHES, "draft_id": draft_id})
                    image_id = result.raise_for_status().json()["id"]
                with Session(engine) as session:
                    generation = session.get(Generation, image_id)
                    if generation.image is None:
                        generation.image = image_data(asset.read_bytes(), postcard=generation.snapshot["postcard"])
                        session.add(GalleryGeneration(id=image_id, publishable=True))
                        session.commit()
                result = await buyer.post("/api/orders", json={"bouquet": BOUQUET, "draft_id": draft_id, "image_id": image_id,
                                                               "comment": "Демонстрационный заказ для защиты Bloom"})
                order_key = result.raise_for_status().json()["key"]

            route = f"/api/orders/{order_key}"
            order = (await buyer.get(route)).raise_for_status().json()
            if order["status"] in {"submitted", "review"}:
                (await florist.post("/api/login", json={"email": email, "password": password})).raise_for_status()
                if order["status"] == "submitted":
                    (await florist.post(route + "/action", json={"action": "take"})).raise_for_status()
                order = (await florist.post(route + "/action", json={"action": "approve"})).raise_for_status().json()
            if order["status"] == "approved":
                order = (await buyer.post(route + "/action", json={"action": "checkout", "contact": {
                    "name": "Тестовый покупатель Bloom", "phone": "0000000000", "address": "Демонстрационный адрес",
                }})).raise_for_status().json()
            if order["status"] != "completed":
                raise RuntimeError(f"Неожиданный статус учебного заказа: {order['status']}")
            print(f"Демонстрационный заказ Bloom завершён: {order['number']}", flush=True)
    finally:
        engine.dispose()


if __name__ == "__main__":
    asyncio.run(prepare_order(os.environ["DATABASE_URL"], Path(os.environ["FRONTEND_DIST"]) / "media" / "bloom-demo-bouquet.webp",
                              os.getenv("FLORIST_EMAIL", "florist@bloom.test"), os.environ["FLORIST_PASSWORD"]))
