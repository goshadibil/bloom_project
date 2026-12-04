from concurrent.futures import ThreadPoolExecutor
import base64
from io import BytesIO
import json
import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient
import httpx
from PIL import Image, ImageDraw

from app.main import create_app


class BloomFlow(unittest.TestCase):
    def setUp(self):
        config = patch.dict(os.environ, {"AI_MODE": "demo", "PUBLIC_DEPLOY": "false", "FLORIST_EMAIL": "florist@bloom.test", "FLORIST_PASSWORD": "bloom-demo-florist"})
        config.start()
        self.addCleanup(config.stop)
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.database_path = Path(self.temp.name) / 'test.sqlite'
        self.database_url = f"sqlite:///{self.database_path}"
        self.app = create_app(self.database_url)
        self.guest = TestClient(self.app)
        self.florist = TestClient(self.app)
        self.addCleanup(self.guest.close)
        self.addCleanup(self.florist.close)
        self.bouquet = {"items": [{"id": "rose-pink", "quantity": 3}], "packaging": "matte-cream", "ribbon": "satin-white", "style": "bow", "postcard": {"id": "universal", "text": "С днём рождения!"}}
        self.contact = {"name": "Иван Петров", "phone": "+79990001122", "address": "Демонстрационный адрес"}

    def florist_login(self):
        result = self.florist.post("/api/login", json={"email": "florist@bloom.test", "password": "bloom-demo-florist"})
        self.assertEqual(result.status_code, 200, result.text)

    def catalog_stock(self, client=None):
        catalog = (client or self.guest).get("/api/catalog").json()["catalog"]
        self.assertIn("stock", catalog["flowers"][0])
        return {row["id"]: row for row in catalog["flowers"]}

    def approve(self, bouquet):
        created = self.guest.post("/api/orders", json={"bouquet": bouquet})
        self.assertEqual(created.status_code, 201, created.text)
        order = "/api/orders/" + created.json()["key"]
        for action in ("take", "approve"):
            changed = self.florist.post(order + "/action", json={"action": action})
            self.assertEqual(changed.status_code, 200, changed.text)
        return order

    def checkout(self, client, order):
        return client.post(order + "/action", json={"action": "checkout", "contact": self.contact})

    def test_guest_order_from_quote_to_history(self):
        quote = self.guest.post("/api/quote", json=self.bouquet)
        self.assertEqual(quote.status_code, 200, quote.text)
        self.assertEqual(quote.json()["total"], 840)
        request = self.guest.post("/api/orders", json={"bouquet": self.bouquet})
        self.assertEqual(request.status_code, 201, request.text)
        url = "/api/orders/" + request.json()["key"]
        contact = self.contact
        self.assertEqual(self.guest.post(url + "/action", json={"action": "checkout", "contact": contact}).status_code, 409)
        self.assertEqual(self.guest.get("/api/florist/orders").status_code, 401)
        self.florist_login()
        queue = self.florist.get("/api/florist/orders").json()
        self.assertEqual(queue[0]["status"], "submitted")
        self.assertEqual(self.florist.post(url + "/action", json={"action": "take"}).status_code, 200)
        self.assertEqual(self.florist.post(url + "/action", json={"action": "take"}).status_code, 409)
        proposal = self.florist.post(url + "/action", json={"action": "propose", "message": "Предлагаю более компактную композицию"})
        self.assertEqual(proposal.status_code, 200, proposal.text)
        self.assertEqual(self.guest.post(url + "/action", json={"action": "accept"}).json()["status"], "approved")
        checked = self.guest.post(url + "/action", json={"action": "checkout", "contact": contact})
        self.assertEqual(checked.json()["status"], "completed")
        self.assertEqual(checked.json()["contact"], contact)
        self.assertIsNone(self.florist.get(url).json()["contact"])
        self.assertEqual(self.guest.post(url + "/action", json={"action": "checkout", "contact": contact}).status_code, 409)
        self.assertEqual(self.guest.post("/api/register", json={"email": "buyer@example.test", "password": "secure-bloom-demo"}).status_code, 201)
        self.assertEqual(self.guest.get("/api/my-orders").json(), [])
        self.assertEqual(self.guest.post(url + "/action", json={"action": "claim"}).status_code, 200)
        self.assertEqual(self.guest.get("/api/my-orders").json()[0]["snapshot"]["total"], 840)

    def test_only_one_florist_session_can_take_an_order(self):
        created = self.guest.post("/api/orders", json={"bouquet": self.bouquet}).json()
        self.florist_login()
        with TestClient(self.app) as another_florist:
            another_florist.post("/api/login", json={"email": "florist@bloom.test", "password": "bloom-demo-florist"})
            def take(client):
                return client.post("/api/orders/" + created["key"] + "/action", json={"action": "take"}).status_code
            with ThreadPoolExecutor(2) as pool:
                self.assertEqual(sorted(pool.map(take, [self.florist, another_florist])), [200, 409])

    def test_invalid_cart_and_budget(self):
        self.assertEqual(self.guest.post("/api/quote", json={"items": [{"id": "rose-pink", "quantity": -1}]}).status_code, 422)
        self.assertEqual(self.guest.post("/api/quote", json={"items": [{"id": "missing", "quantity": 1}]}).status_code, 422)
        response = self.guest.post("/api/advice", json={"bouquet": self.bouquet, "message": "Что можно собрать до 10 рублей?"})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertIsNone(response.json()["bouquet"])

    def test_budget_followup_keeps_the_flowers_buyer_named(self):
        first = self.guest.post("/api/advice", json={"bouquet": self.bouquet, "message": "Сократи стоимость до 800 рублей"})
        self.assertIsNone(first.json()["bouquet"])
        reply = self.guest.post("/api/advice", json={
            "bouquet": self.bouquet, "message": "Оставь розы, остальное можно убрать", "budget": first.json()["budget"],
        })
        self.assertEqual(reply.status_code, 200, reply.text)
        proposal = reply.json()["bouquet"]
        self.assertIsNotNone(proposal)
        self.assertEqual(proposal["items"], self.bouquet["items"])
        total = self.guest.post("/api/quote", json=proposal).json()["total"]
        self.assertLessEqual(total, 800)

    def test_catalog_lists_all_kinds_even_without_ai(self):
        data = self.guest.get("/api/catalog").json()
        self.assertEqual(data["mode"], "demo")
        self.assertEqual(len({entry["kind"] for entry in data["catalog"]["flowers"]}), 12)
        self.assertTrue(all(entry["available"] for entry in data["catalog"]["flowers"]))

    def test_new_postcard_is_free_and_keeps_selected_decoration(self):
        data = self.guest.get("/api/catalog").json()["catalog"]
        self.assertEqual([row["id"] for row in data["postcards"]], ["universal"])
        self.assertTrue(all(row["price"] == 0 and "stock" not in row for row in data["ribbons"]))
        self.assertTrue(all("stock" not in row for row in data["packaging"]))
        self.assertEqual([row["id"] for row in data["flowers"] if row["is_greenery"]], ["eucalyptus-green"])
        quoted = self.guest.post("/api/quote", json={
            **self.bouquet, "postcard": {"id": "universal", "text": "", "color": "turquoise", "design": "line"},
        })
        self.assertEqual(quoted.status_code, 200, quoted.text)
        snapshot = quoted.json()
        self.assertEqual(snapshot["total"], 840)
        card = snapshot["postcard"]
        self.assertEqual((card["text"], card["color"], card["design"]), ("", "turquoise", "line"))
        self.assertEqual(card["hex"], "#39BCD2")
        self.assertNotIn("recipient", card)
        self.assertNotIn("sender", card)

    def test_checkout_decrements_once_and_live_stock_survives_restart(self):
        self.florist_login()
        initial = self.catalog_stock()["rose-pink"]["stock"]
        self.assertGreater(initial, 3)
        image = self.guest.post("/api/generate", json={"bouquet": self.bouquet}).json()
        order = self.approve(self.bouquet)
        self.assertEqual(self.catalog_stock()["rose-pink"]["stock"], initial)
        checked = self.checkout(self.guest, order)
        self.assertEqual(checked.status_code, 200, checked.text)
        self.assertEqual(self.checkout(self.guest, order).status_code, 409)
        self.assertEqual(self.catalog_stock()["rose-pink"]["stock"], initial - 3)
        over_limit = self.guest.post("/api/quote", json={"items": [{"id": "rose-pink", "quantity": initial}]})
        self.assertEqual(over_limit.status_code, 409, over_limit.text)
        self.assertEqual(over_limit.json()["code"], "stock_conflict")
        self.assertNotIn("stock", image["snapshot"]["items"][0])
        reuse = self.guest.post("/api/orders", json={"bouquet": self.bouquet, "image_id": image["id"]})
        self.assertEqual(reuse.status_code, 201, reuse.text)
        with TestClient(create_app(self.database_url)) as restarted:
            self.assertEqual(self.catalog_stock(restarted)["rose-pink"]["stock"], initial - 3)

    def test_competing_checkouts_roll_back_stock_and_history_for_the_losing_order(self):
        self.florist_login()
        rows = self.catalog_stock()
        rose_stock = rows["rose-pink"]["stock"]
        daisy_stock = rows["daisy-white"]["stock"]
        bouquet = {"items": [{"id": "daisy-white", "quantity": 1}, {"id": "rose-pink", "quantity": rose_stock}]}
        orders = [self.approve(bouquet), self.approve(bouquet)]

        def place(order):
            with TestClient(self.app) as buyer:
                return self.checkout(buyer, order)

        with ThreadPoolExecutor(2) as pool:
            results = list(pool.map(place, orders))
        self.assertEqual(sorted(result.status_code for result in results), [200, 409])
        losing_index = next(i for i, result in enumerate(results) if result.status_code == 409)
        conflict = results[losing_index].json()
        self.assertEqual(conflict["code"], "stock_conflict")
        self.assertIn("Роза", conflict["detail"])
        losing_order = self.guest.get(orders[losing_index]).json()
        self.assertEqual(losing_order["status"], "approved")
        self.assertEqual(losing_order["history"][-1]["status"], "approved")
        self.assertIsNone(losing_order["contact"])
        rows = self.catalog_stock()
        self.assertEqual(rows["daisy-white"]["stock"], daisy_stock - 1)
        self.assertEqual(rows["rose-pink"]["stock"], 0)
        self.assertFalse(rows["rose-pink"]["available"])
        self.assertGreater(rows["rose-white"]["stock"], 0)

        for path, data in (("/api/quote", self.bouquet), ("/api/generate", {"bouquet": self.bouquet}), ("/api/orders", {"bouquet": self.bouquet})):
            response = self.guest.post(path, json=data)
            self.assertEqual(response.status_code, 409, response.text)
            self.assertEqual(response.json()["code"], "stock_conflict")

        response = self.guest.post("/api/advice", json={"bouquet": {}, "message": "Собери нежный букет"})
        self.assertEqual(response.status_code, 200, response.text)
        proposal = response.json()["bouquet"]
        self.assertIsNotNone(proposal)
        self.assertNotIn("rose-pink", [item["id"] for item in proposal["items"]])
        self.assertEqual(self.guest.post("/api/quote", json=proposal).status_code, 200)

    def test_migration_seeds_inventory_without_repricing_historical_snapshots(self):
        self.florist_login()
        order = self.approve(self.bouquet)
        recorded = self.guest.get(order).json()
        legacy = recorded["snapshot"]
        legacy["total"] = 980
        legacy["prices"].update(ribbon=60, postcard=80)
        legacy["ribbon"]["price"] = 60
        legacy["postcard"] = {"id": "birthday", "price": 80, "text": "С днём рождения!", "recipient": "Маме", "sender": "От сына"}
        legacy["items"][0].pop("is_greenery", None)
        with sqlite3.connect(self.database_path) as db:
            db.execute("UPDATE orders SET snapshot = ? WHERE key = ?", (json.dumps(legacy), recorded["key"]))
            db.execute("DROP TABLE IF EXISTS flower_stock")
        with TestClient(create_app(self.database_url)) as restarted:
            self.assertGreater(self.catalog_stock(restarted)["rose-pink"]["stock"], 0)
            checked = self.checkout(restarted, order)
            self.assertEqual(checked.status_code, 200, checked.text)
            self.assertEqual(checked.json()["snapshot"], legacy)
            self.assertEqual(restarted.post("/api/quote", json=self.bouquet).json()["total"], 840)

    def test_demo_postcard_polishes_the_supplied_draft(self):
        message = "Черновик: Лена, пусть твой первый концерт пройдёт чудесно"
        response = self.guest.post("/api/postcard-text", json={"message": message})
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()["text"]
        self.assertIn("Лена", result)
        self.assertIn("первый концерт", result)
        self.assertNotIn("Черновик", result)

    def test_regeneration_preserves_bouquet(self):
        first = self.guest.post("/api/generate", json={"bouquet": self.bouquet, "wishes": ""})
        second = self.guest.post("/api/generate", json={"bouquet": self.bouquet, "wishes": "Сделай компактнее"})
        self.assertEqual(first.status_code, 201, first.text)
        self.assertEqual(second.status_code, 201, second.text)
        self.assertNotEqual(first.json()["id"], second.json()["id"])
        self.assertEqual(first.json()["snapshot"], second.json()["snapshot"])
        modified = {**self.bouquet, "ribbon": None}
        result = self.guest.post("/api/orders", json={"bouquet": modified, "image_id": first.json()["id"]})
        self.assertEqual(result.status_code, 422)

    def test_submit_reuses_legacy_generation_with_matching_composition(self):
        bouquet = {**self.bouquet, "postcard": None}
        generation = self.guest.post("/api/generate", json={"bouquet": bouquet}).json()
        legacy = generation["snapshot"]
        legacy["items"][0].pop("is_greenery", None)
        legacy["ribbon"]["price"] = 60
        legacy["prices"]["ribbon"] = 60
        legacy["total"] = 900
        with sqlite3.connect(self.database_path) as db:
            db.execute("UPDATE generations SET snapshot = ? WHERE id = ?", (json.dumps(legacy), generation["id"]))
        created = self.guest.post("/api/orders", json={"bouquet": bouquet, "image_id": generation["id"]})
        self.assertEqual(created.status_code, 201, created.text)
        self.assertEqual(created.json()["snapshot"]["total"], 840)
        self.assertEqual(created.json()["images"][0]["snapshot"], legacy)
        self.florist_login()
        action_url = "/api/orders/" + created.json()["key"] + "/action"
        self.assertEqual(self.florist.post(action_url, json={"action": "take"}).status_code, 200)
        proposed = self.florist.post(action_url, json={"action": "propose", "image_id": generation["id"], "message": "Предлагаю этот вариант."})
        self.assertEqual(proposed.status_code, 200, proposed.text)

    def test_submit_requires_new_image_for_a_new_postcard_design(self):
        generation = self.guest.post("/api/generate", json={"bouquet": self.bouquet}).json()
        legacy = generation["snapshot"]
        legacy["postcard"] = {"id": "universal", "price": 60, "text": "С днём рождения!", "recipient": "Маме", "sender": "От сына"}
        with sqlite3.connect(self.database_path) as db:
            db.execute("UPDATE generations SET snapshot = ? WHERE id = ?", (json.dumps(legacy), generation["id"]))
        rejected = self.guest.post("/api/orders", json={"bouquet": self.bouquet, "image_id": generation["id"]})
        self.assertEqual(rejected.status_code, 422, rejected.text)

    def test_real_image_is_saved_and_budget_survives_restart(self):
        image_file = BytesIO()
        source = Image.new("RGB", (192, 256), (235, 239, 241))
        ImageDraw.Draw(source).ellipse((51, 52, 141, 211), fill=(195, 79, 93))
        source.save(image_file, "PNG")
        example_png = base64.b64encode(image_file.getvalue()).decode("ascii")

        def image_provider(url, *, json, **options):
            self.assertEqual(url, "https://provider.example.test/v1/media")
            self.assertEqual(json["model"], "google/gemini-3.1-flash-lite-image")
            self.assertEqual(json["input"]["aspect_ratio"], "3:4")
            self.assertEqual(json["input"]["image_resolution"], "1K")
            self.assertNotIn("С днём рождения!", json["input"]["prompt"])
            self.assertIn("its own continuous stem", json["input"]["prompt"])
            self.assertIn("Do not draw any card", json["input"]["prompt"])
            self.assertTrue(json["async"])
            return httpx.Response(200, json={"status": "pending", "id": "aig_unit_test"}, request=httpx.Request("POST", url))

        def poll_provider(url, **options):
            self.assertEqual(url, "https://provider.example.test/v1/media/aig_unit_test")
            return httpx.Response(200, json={"status": "completed", "data": {"b64_json": example_png}}, request=httpx.Request("GET", url))

        with patch.dict(os.environ, {"AI_MODE": "real", "AI_DAILY_IMAGES": "1", "POLZA_BASE_URL": "https://provider.example.test/v1",
                                     "POLZA_API_KEY": "test-key-not-a-secret", "AI_IMAGE_MODEL": "google/gemini-3.1-flash-lite-image"}):
            with patch("app.ai.httpx.post", side_effect=image_provider), patch("app.ai.httpx.get", side_effect=poll_provider), patch("app.ai.sleep"):
                response = self.guest.post("/api/generate", json={"bouquet": self.bouquet})
                self.assertEqual(response.status_code, 201, response.text)
                self.assertTrue(response.json()["has_image"])
                image = self.guest.get("/api/generations/" + response.json()["id"]).json()["image"]
                self.assertTrue(image.startswith("data:image/png;base64,"))
                with Image.open(BytesIO(base64.b64decode(image.split(",", 1)[1]))) as normalized:
                    self.assertEqual(normalized.size, (768, 1024))
                    self.assertEqual(normalized.getpixel((0, 0))[3], 0)
                    self.assertEqual(normalized.getpixel((384, 512)), (195, 79, 93, 255))
                    pixels = {color for _, color in normalized.crop((560, 800, 745, 985)).getcolors(40_000)}
                    self.assertIn((57, 188, 210, 255), pixels)
                    self.assertIn((233, 130, 72, 255), pixels)
            with TestClient(create_app(self.database_url)) as restarted:
                exhausted = restarted.post("/api/generate", json={"bouquet": self.bouquet})
                self.assertEqual(exhausted.status_code, 429)

    def test_real_advice_rejects_a_variant_not_in_the_catalog(self):
        response = httpx.Response(200, request=httpx.Request("POST", "https://provider.example.test"), json={
            "choices": [{"message": {"content": '{"message":"Совет","bouquet":{"items":[{"id":"unknown-stem","quantity":1}]}}'}}],
        })
        with patch.dict(os.environ, {"AI_MODE": "real", "POLZA_BASE_URL": "https://provider.example.test/v1",
                                     "AI_CHAT_MODEL": "deepseek/deepseek-v4-flash", "POLZA_API_KEY": "test-key-not-a-secret"}):
            with patch("app.ai.httpx.post", return_value=response):
                result = self.guest.post("/api/advice", json={"bouquet": self.bouquet, "message": "Собери нежный букет"})
        self.assertEqual(result.status_code, 502)
        self.assertIn("не прошёл проверку каталога", result.json()["detail"])
