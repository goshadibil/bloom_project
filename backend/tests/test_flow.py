from concurrent.futures import ThreadPoolExecutor
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient
import httpx

from app.main import create_app


class BloomFlow(unittest.TestCase):
    def setUp(self):
        config = patch.dict(os.environ, {"AI_MODE": "demo", "PUBLIC_DEPLOY": "false", "FLORIST_EMAIL": "florist@bloom.test", "FLORIST_PASSWORD": "bloom-demo-florist"})
        config.start()
        self.addCleanup(config.stop)
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.database_url = f"sqlite:///{Path(self.temp.name) / 'test.sqlite'}"
        self.app = create_app(self.database_url)
        self.guest = TestClient(self.app)
        self.florist = TestClient(self.app)
        self.addCleanup(self.guest.close)
        self.addCleanup(self.florist.close)
        self.bouquet = {"items": [{"id": "rose-pink", "quantity": 3}], "packaging": "matte-cream", "ribbon": "satin-white", "style": "bow", "postcard": {"id": "birthday", "text": "С днём рождения!"}}

    def florist_login(self):
        result = self.florist.post("/api/login", json={"email": "florist@bloom.test", "password": "bloom-demo-florist"})
        self.assertEqual(result.status_code, 200, result.text)

    def test_guest_order_from_quote_to_history(self):
        quote = self.guest.post("/api/quote", json=self.bouquet)
        self.assertEqual(quote.status_code, 200, quote.text)
        self.assertEqual(quote.json()["total"], 980)
        request = self.guest.post("/api/orders", json={"bouquet": self.bouquet})
        self.assertEqual(request.status_code, 201, request.text)
        url = "/api/orders/" + request.json()["key"]
        contact = {"name": "Иван Петров", "phone": "+79990001122", "address": "Демонстрационный адрес"}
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
        self.assertEqual(self.guest.get("/api/my-orders").json()[0]["snapshot"]["total"], 980)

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

    def test_real_image_is_saved_and_budget_survives_restart(self):
        example_png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aVy0AAAAASUVORK5CYII="
        def image_provider(url, *, json, **options):
            self.assertEqual(url, "https://provider.example.test/v1/images/generations")
            self.assertEqual(json["model"], "img-flux/schnell")
            self.assertEqual(json["response_format"], "b64_json")
            self.assertNotIn("С днём рождения!", json["prompt"])
            return httpx.Response(200, json={"data": [{"b64_json": example_png}]}, request=httpx.Request("POST", url))

        with patch.dict(os.environ, {"AI_MODE": "real", "AI_DAILY_IMAGES": "1", "IMAGE_BASE_URL": "https://provider.example.test/v1",
                                     "IMAGE_API_KEY": "test-key-not-a-secret", "IMAGE_MODEL": "img-flux/schnell"}):
            with patch("app.ai.httpx.post", side_effect=image_provider):
                response = self.guest.post("/api/generate", json={"bouquet": self.bouquet})
                self.assertEqual(response.status_code, 201, response.text)
                self.assertTrue(response.json()["has_image"])
                image = self.guest.get("/api/generations/" + response.json()["id"]).json()["image"]
                self.assertEqual(image, "data:image/png;base64," + example_png)
            with TestClient(create_app(self.database_url)) as restarted:
                exhausted = restarted.post("/api/generate", json={"bouquet": self.bouquet})
                self.assertEqual(exhausted.status_code, 429)

    def test_real_advice_rejects_a_variant_not_in_the_catalog(self):
        response = httpx.Response(200, request=httpx.Request("POST", "https://provider.example.test"), json={
            "choices": [{"message": {"content": '{"message":"Совет","bouquet":{"items":[{"id":"unknown-stem","quantity":1}]}}'}}],
        })
        with patch.dict(os.environ, {"AI_MODE": "real", "CHAT_BASE_URL": "https://provider.example.test/v1",
                                     "CHAT_MODEL": "openai/gpt-4o-mini", "CHAT_API_KEY": "test-key-not-a-secret"}):
            with patch("app.ai.httpx.post", return_value=response):
                result = self.guest.post("/api/advice", json={"bouquet": self.bouquet, "message": "Собери нежный букет"})
        self.assertEqual(result.status_code, 502)
        self.assertIn("не прошёл проверку каталога", result.json()["detail"])
