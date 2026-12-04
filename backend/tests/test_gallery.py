import base64
from io import BytesIO
import os
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch
from uuid import uuid4

from fastapi.testclient import TestClient
from PIL import Image, PngImagePlugin

from app.main import create_app


class PublicGallery(unittest.TestCase):
    def setUp(self):
        settings = patch.dict(os.environ, {
            "AI_MODE": "demo", "PUBLIC_DEPLOY": "false", "FLORIST_EMAIL": "florist@bloom.test",
            "FLORIST_PASSWORD": "bloom-demo-florist",
        })
        settings.start()
        self.addCleanup(settings.stop)
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.database_path = Path(temp.name) / "test.sqlite"
        self.database_url = f"sqlite:///{self.database_path}"
        app = create_app(self.database_url)
        self.buyer = self.client(app)
        self.florist = self.client(app)
        self.public = self.client(app)
        login = self.florist.post("/api/login", json={"email": "florist@bloom.test", "password": "bloom-demo-florist"})
        self.assertEqual(login.status_code, 200, login.text)
        self.bouquet = {
            "items": [{"id": "rose-pink", "quantity": 1}], "ribbon": "satin-white", "packaging": "matte-cream",
            "postcard": {"id": "universal", "text": "Личное поздравление для Нины"},
        }
        self.contact = {"name": "Иван Петров", "phone": "+79990001122", "address": "Демонстрационный адрес"}

    def client(self, app):
        client = TestClient(app)
        self.addCleanup(client.close)
        return client

    @staticmethod
    def png(color):
        png = BytesIO()
        metadata = PngImagePlugin.PngInfo()
        metadata.add_text("owner", "owner@example.test")
        Image.new("RGB", (6, 8), color).save(png, "PNG", pnginfo=metadata)
        return "data:image/png;base64," + base64.b64encode(png.getvalue()).decode("ascii")

    def order(self, *, bouquet=None, image_id=None, take=True, **details):
        result = self.buyer.post("/api/orders", json={
            "bouquet": bouquet or self.bouquet, "image_id": image_id, "comment": "Доставить Ивану Петрову", **details,
        })
        self.assertEqual(result.status_code, 201, result.text)
        order = result.json()
        if take:
            self.action(self.florist, order, "take")
        return order

    def action(self, client, order, action, **data):
        result = client.post(f"/api/orders/{order['key']}/action", json={"action": action, **data})
        self.assertEqual(result.status_code, 200, result.text)
        return result.json()

    def generate(self, client, *, image=None, **data):
        if image:
            with patch.dict(os.environ, {"AI_MODE": "real", "POLZA_API_KEY": "mock-key"}), patch("app.ai.generate", return_value=image):
                result = client.post("/api/generate", json=data)
        else:
            result = client.post("/api/generate", json=data)
        self.assertEqual(result.status_code, 201, result.text)
        return result.json()["id"]

    def gallery(self, client=None):
        result = (client or self.public).get("/api/gallery")
        self.assertEqual(result.status_code, 200, result.text)
        return result.json()

    def verify_generation(self, generation_id, caption):
        with sqlite3.connect(self.database_path) as db:
            db.execute("INSERT OR REPLACE INTO gallery_verified_generations (id, caption) VALUES (?, ?)", (generation_id, caption))

    def test_completed_anonymous_order_exposes_only_accepted_final_image_and_safe_wishes(self):
        draft = self.generate(self.buyer, bouquet=self.bouquet, wishes="Компактнее", image=self.png("blue"))
        self.verify_generation(draft, "Компактная композиция")
        order = self.order(image_id=draft, take=False)
        self.assertEqual(self.gallery(), [])
        self.action(self.florist, order, "take")
        initial, = self.gallery()
        self.assertEqual(initial["wishes"], "Компактная композиция")
        final = self.generate(self.florist, order_key=order["key"], wishes="Собрать стебли чуть свободнее", image=self.png("red"))
        self.verify_generation(final, "Свободная композиция")
        self.action(self.florist, order, "propose", image_id=final, message="Новая версия")
        self.assertEqual(self.gallery(), [initial])
        self.action(self.buyer, order, "accept")
        accepted, = self.gallery()
        self.assertEqual(accepted["id"], initial["id"])
        self.assertNotEqual(accepted["image_url"], initial["image_url"])
        self.assertEqual(self.public.get(initial["image_url"]).status_code, 404)
        self.action(self.buyer, order, "checkout", contact=self.contact)

        item, = self.gallery()
        self.assertEqual(set(item), {"id", "image_url", "image_kind", "wishes", "wishes_hidden", "items", "packaging", "ribbon", "style"})
        self.assertEqual(item["wishes"], "Свободная композиция")
        self.assertFalse(item["wishes_hidden"])
        self.assertEqual(item["image_kind"], "final")
        self.assertEqual(item["items"][0]["id"], "rose-pink")
        self.assertEqual(item["ribbon"]["width"], 25)
        for secret in (order["key"], order["number"], draft, final, "Иван", "79990001122", "поздравление", "Новая версия"):
            self.assertNotIn(secret, str(item))
        image = self.public.get(item["image_url"])
        self.assertEqual(image.status_code, 200, image.text if image.status_code != 200 else "")
        self.assertEqual(image.headers["content-type"], "image/png")
        with Image.open(BytesIO(image.content)) as accepted:
            self.assertEqual(accepted.convert("RGB").getpixel((0, 0)), (255, 0, 0))
            self.assertNotIn("owner", accepted.info)
        self.assertEqual(self.public.get(f"/api/gallery/{draft}/image").status_code, 404)
        self.assertEqual(self.public.get(f"/api/orders/{item['id']}").status_code, 404)

    def test_gallery_keeps_six_latest_first_takes_and_returns_oldest_first(self):
        orders = []
        for amount in range(1, 8):
            flower = "rose-pink" if amount % 2 else "rose-white"
            orders.append(self.order(bouquet={"items": [{"id": flower, "quantity": amount}]}, take=False))
        for order in reversed(orders):
            self.action(self.florist, order, "take")
        for order in orders:
            self.action(self.florist, order, "approve")
            self.action(self.buyer, order, "checkout", contact=self.contact)
        items = self.gallery()
        self.assertEqual([item["items"][0]["quantity"] for item in items], [6, 5, 4, 3, 2, 1])
        self.assertTrue(all(item["image_kind"] == "unavailable" for item in items))

    def test_public_wishes_omit_profanity_pii_and_unknown_text_but_keep_the_demo_preview(self):
        cases = [
            ("Пышный букет, стебли расположить асимметрично", "Пышный букет, стебли расположить асимметрично"),
            ("Пышнее, мой email buyer@example.test", None),
            ("Подготовить Ивану Петрову", None),
            ("Сделайте уже нормальный букет, блядь", None),
            ("Оставить рядом с домом на улице Музыкальной", None),
        ]
        for index, (input_text, expected) in enumerate(cases):
            with self.subTest(wishes=input_text):
                bouquet = {"items": [{"id": "rose-pink", "quantity": index + 1}]}
                preview = self.generate(self.buyer, bouquet=bouquet, wishes="Компактнее")
                order = self.order(bouquet=bouquet, image_id=preview)
                self.action(self.florist, order, "approve")
                self.action(self.buyer, order, "checkout", contact=self.contact)
                with sqlite3.connect(self.database_path) as db:
                    db.execute("DELETE FROM gallery_publications WHERE order_key=?", (order["key"],))
                    db.execute("UPDATE generations SET wishes=? WHERE id=?", (input_text, preview))
                with TestClient(create_app(self.database_url)) as restarted:
                    newest = self.gallery(restarted)[-1]
                self.assertEqual(newest["wishes"], expected)
                self.assertEqual(newest["wishes_hidden"], expected is None)
                self.assertEqual(newest["image_kind"], "demo")
                self.assertIsNone(newest["image_url"])

    def test_migration_with_old_card_image_keeps_order_private_and_uses_no_photo(self):
        historical = self.generate(self.buyer, bouquet=self.bouquet, wishes="Компактнее")
        order = self.order(image_id=historical)
        self.action(self.florist, order, "approve")
        self.action(self.buyer, order, "checkout", contact=self.contact)
        previous, = self.gallery()
        with sqlite3.connect(self.database_path) as db:
            db.execute("UPDATE generations SET mode='real', image=? WHERE id=?", (self.png("red"), historical))
            db.execute("DELETE FROM gallery_verified_generations WHERE id=?", (historical,))
            db.execute("DELETE FROM gallery_publications WHERE order_key=?", (order["key"],))
        with TestClient(create_app(self.database_url)) as restarted:
            item, = self.gallery(restarted)
            self.assertEqual(item["id"], previous["id"])
            self.assertEqual(item["image_kind"], "unavailable")
            self.assertIsNone(item["image_url"])
            self.assertEqual(item["wishes"], "Компактнее")
            self.assertEqual(restarted.get(f"/api/gallery/{item['id']}/image").status_code, 404)

    def test_explicitly_publishable_static_demo_photo_keeps_demo_identity(self):
        version = self.generate(self.buyer, bouquet=self.bouquet, wishes="Компактнее")
        order = self.order(image_id=version)
        self.action(self.florist, order, "approve")
        self.action(self.buyer, order, "checkout", contact=self.contact)
        with sqlite3.connect(self.database_path) as db:
            db.execute("UPDATE generations SET image=? WHERE id=?", (self.png("red"), version))
        self.verify_generation(version, "Компактная композиция")
        item, = self.gallery()
        self.assertEqual(item["image_kind"], "demo")
        self.assertTrue(item["image_url"])
        self.assertEqual(self.public.get(item["image_url"]).status_code, 200)

    def test_gallery_opt_out_is_persisted_through_retries_and_checkout(self):
        draft_id = str(uuid4())
        order = self.order(publish_in_gallery=False, draft_id=draft_id)
        retry = self.order(publish_in_gallery=True, draft_id=draft_id, take=False)
        self.assertEqual(retry["key"], order["key"])
        self.assertFalse(retry["publish_in_gallery"])
        self.assertEqual(self.gallery(), [])
        self.action(self.florist, order, "approve")
        self.action(self.buyer, order, "checkout", contact=self.contact)
        with TestClient(create_app(self.database_url)) as restarted:
            self.assertEqual(self.gallery(restarted), [])

    def test_review_hides_unverified_image_and_raw_wishes_even_without_postcard(self):
        bouquet = {"items": [{"id": "rose-pink", "quantity": 1}]}
        draft = self.generate(self.buyer, bouquet=bouquet, wishes="Компактнее", image=self.png("blue"))
        with sqlite3.connect(self.database_path) as db:
            db.execute("DELETE FROM gallery_verified_generations WHERE id=?", (draft,))
            db.execute("UPDATE generations SET wishes=? WHERE id=?", ("Поздравление для Марии", draft))
        order = self.order(bouquet=bouquet, image_id=draft)
        item, = self.gallery()
        self.assertIsNone(item["image_url"])
        self.assertIsNone(item["wishes"])
        self.assertTrue(item["wishes_hidden"])
        self.assertEqual(self.public.get(f"/api/gallery/{item['id']}/image").status_code, 404)
        self.action(self.florist, order, "refuse", message="Исправьте композицию")
        self.assertEqual(self.gallery(), [])

    def test_migration_does_not_publish_preexisting_orders_that_were_still_in_review(self):
        order = self.order()
        with sqlite3.connect(self.database_path) as db:
            db.execute("DELETE FROM gallery_entries WHERE order_key=?", (order["key"],))
            db.execute("DELETE FROM gallery_publications WHERE order_key=?", (order["key"],))
        restarted = create_app(self.database_url)
        with TestClient(restarted, cookies=self.florist.cookies) as florist, TestClient(restarted) as public:
            self.assertEqual(self.gallery(public), [])
            self.action(florist, order, "approve")
            self.action(public, order, "checkout", contact=self.contact)
            self.assertEqual(self.gallery(public), [])
