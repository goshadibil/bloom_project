from concurrent.futures import ThreadPoolExecutor
import base64
import json
from datetime import datetime, timezone
from io import BytesIO
import os
from pathlib import Path
import sqlite3
import tempfile
from threading import Event
import unittest
from unittest.mock import patch
from uuid import uuid4

from fastapi.testclient import TestClient
import httpx
from PIL import Image, ImageDraw

from app.main import create_app


class SubmissionAndLimits(unittest.TestCase):
    def setUp(self):
        settings = patch.dict(os.environ, {
            "AI_MODE": "demo", "PUBLIC_DEPLOY": "false", "FLORIST_EMAIL": "florist@bloom.test",
            "FLORIST_PASSWORD": "bloom-demo-florist", "AI_MAX_IMAGE_GENERATIONS_PER_BOUQUET": "5",
        })
        settings.start()
        self.addCleanup(settings.stop)
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.database_path = Path(temp.name) / "test.sqlite"
        self.database_url = f"sqlite:///{self.database_path}"
        self.app = create_app(self.database_url)
        self.buyer = self.client()
        self.florist = self.client()
        self.draft = str(uuid4())
        self.bouquet = {"items": [{"id": "rose-pink", "quantity": 3}]}

    def client(self):
        client = TestClient(self.app)
        self.addCleanup(client.close)
        client.get("/api/catalog")
        return client

    def real_mode(self, **settings):
        return patch.dict(os.environ, {
            "AI_MODE": "real", "POLZA_BASE_URL": "https://provider.example.test/v1", "POLZA_API_KEY": "test-key",
            "AI_DAILY_IMAGES": "8", "AI_DAILY_TEXT_ACCOUNT": "2", "AI_DAILY_TEXT_GUEST": "1",
            **settings,
        })

    def submit(self, client=None, **changes):
        return (client or self.buyer).post("/api/orders", json={"bouquet": self.bouquet, "draft_id": self.draft, **changes})

    def draft_image(self, **changes):
        return self.buyer.post("/api/generate", json={"bouquet": self.bouquet, "draft_id": self.draft, **changes})

    def florist_login(self):
        result = self.florist.post("/api/login", json={"email": "florist@bloom.test", "password": "bloom-demo-florist"})
        self.assertEqual(result.status_code, 200, result.text)

    def action(self, client, order_key, action, **changes):
        return client.post(f"/api/orders/{order_key}/action", json={"action": action, **changes})

    @staticmethod
    def png_reference():
        png = BytesIO()
        image = Image.new("RGB", (40, 60), (235, 239, 241))
        ImageDraw.Draw(image).ellipse((10, 10, 30, 50), fill=(195, 79, 93))
        image.save(png, "PNG")
        return base64.b64encode(png.getvalue()).decode("ascii")

    def image_provider(self, url, **settings):
        encoded = self.png_reference()
        return httpx.Response(200, json={"status": "completed", "data": {"b64_json": encoded}}, request=httpx.Request("POST", url))

    @staticmethod
    def text_provider(url, *, json, **settings):
        content = '{"message":"Совет","bouquet":null}' if "response_format" in json else "Тёплое поздравление!"
        return httpx.Response(200, json={"choices": [{"message": {"content": content}}]}, request=httpx.Request("POST", url))

    def test_submit_retries_across_concurrent_requests_and_restart_after_stock_changes(self):
        same_buyer = self.client()
        same_buyer.cookies.set("bloom_draft", self.buyer.cookies.get("bloom_draft"))
        with ThreadPoolExecutor(2) as pool:
            submissions = list(pool.map(self.submit, [self.buyer, same_buyer]))
        self.assertEqual([result.status_code for result in submissions], [201, 201])
        keys = [result.json()["key"] for result in submissions]
        self.assertEqual(keys[0], keys[1])
        forbidden = self.submit(self.client())
        self.assertEqual(forbidden.status_code, 404, forbidden.text)
        self.assertEqual(forbidden.json()["code"], "draft_not_found")
        with sqlite3.connect(self.database_path) as db:
            db.execute("UPDATE flower_stock SET quantity = 0 WHERE id = 'rose-pink'")
        with TestClient(create_app(self.database_url), cookies=self.buyer.cookies) as restarted:
            retried = self.submit(restarted)
            self.assertEqual(retried.status_code, 201, retried.text)
            self.assertEqual(retried.json()["key"], keys[0])
            other_bouquet = {"items": [{"id": "daisy-white", "quantity": 1}]}
            new = self.submit(restarted, draft_id=str(uuid4()), bouquet=other_bouquet)
            self.assertEqual(new.status_code, 201, new.text)
            self.assertNotEqual(new.json()["key"], keys[0])

    def test_draft_image_allowance_follows_order_and_is_separate_for_florist(self):
        first = self.draft_image()
        self.assertEqual(first.status_code, 201, first.text)
        self.assertEqual(first.json()["image_attempts"], 1)
        self.assertEqual(self.draft_image().status_code, 201)
        submitted = self.submit(image_id=first.json()["id"])
        self.assertEqual(submitted.status_code, 201, submitted.text)
        order_key = submitted.json()["key"]
        self.florist_login()
        self.assertEqual(self.action(self.florist, order_key, "take").status_code, 200)
        florist_image = self.florist.post("/api/generate", json={"order_key": order_key})
        self.assertEqual(florist_image.status_code, 201, florist_image.text)
        self.assertEqual(florist_image.json()["image_attempts"], 1)
        self.assertEqual(self.action(self.florist, order_key, "refuse", message="Измените визуализацию").status_code, 200)
        third = self.buyer.post("/api/generate", json={"order_key": order_key})
        self.assertEqual(third.status_code, 201, third.text)
        self.assertEqual(third.json()["image_attempts"], 3)
        for attempt in (4, 5):
            generated = self.buyer.post("/api/generate", json={"order_key": order_key})
            self.assertEqual(generated.status_code, 201, generated.text)
            self.assertEqual(generated.json()["image_attempts"], attempt)
        with TestClient(create_app(self.database_url), cookies=self.buyer.cookies) as restarted:
            limit = restarted.post("/api/generate", json={"order_key": order_key})
            self.assertEqual(limit.status_code, 429, limit.text)
            self.assertEqual(limit.json()["code"], "image_bouquet_limit")

    def test_proposed_order_allows_buyers_to_request_review_but_not_generate_or_resend(self):
        result = self.submit()
        self.assertEqual(result.status_code, 201, result.text)
        order_key = result.json()["key"]
        self.florist_login()
        self.assertEqual(self.action(self.florist, order_key, "take").status_code, 200)
        self.assertEqual(self.action(self.florist, order_key, "propose", message="Новая композиция").status_code, 200)
        self.assertEqual(self.buyer.post("/api/generate", json={"order_key": order_key}).status_code, 409)
        self.assertEqual(self.action(self.buyer, order_key, "resend").status_code, 409)
        self.assertEqual(self.action(self.buyer, order_key, "request_new").status_code, 200)

    def test_image_local_rejections_leave_quota_unspent_and_overlapping_calls_do_not_reach_provider(self):
        entered = Event()
        release = Event()
        def image_provider(url, **settings):
            entered.set()
            if not release.wait(5):
                raise TimeoutError("concurrent image request did not return")
            return self.image_provider(url, **settings)

        with self.real_mode(AI_DAILY_IMAGES="1"), patch("app.ai.httpx.post", side_effect=image_provider) as provider:
            with patch.dict(os.environ, {"POLZA_API_KEY": ""}):
                self.assertEqual(self.draft_image().status_code, 503)
            invalid = self.draft_image(reference_image="data:image/png;base64,Zm9v")
            self.assertEqual(invalid.status_code, 422, invalid.text)
            outsider = self.client()
            outsider.cookies.set("bloom_draft", self.buyer.cookies.get("bloom_draft"))
            with ThreadPoolExecutor(1) as pool:
                pending = pool.submit(self.draft_image)
                try:
                    self.assertTrue(entered.wait(5))
                    busy = outsider.post("/api/generate", json={"bouquet": self.bouquet, "draft_id": self.draft})
                    self.assertEqual(busy.status_code, 409, busy.text)
                    self.assertEqual(busy.json()["code"], "image_in_progress")
                finally:
                    release.set()
                self.assertEqual(pending.result().status_code, 201)
            self.assertEqual(provider.call_count, 1)
            capped = self.draft_image(draft_id=str(uuid4()))
            self.assertEqual(capped.status_code, 429, capped.text)
            self.assertEqual(capped.json()["code"], "image_daily_limit")

    def test_text_limit_is_shared_by_endpoints_and_persists_per_identity(self):
        advice = {"bouquet": self.bouquet, "message": "Что можно добавить?", "history": [{"role": "user", "text": "На годовщину"}]}
        greeting = {"message": "Поздравление для годовщины"}
        with self.real_mode(), patch("app.ai.httpx.post", side_effect=self.text_provider) as provider:
            local = self.buyer.post("/api/advice", json={**advice, "budget": 1})
            self.assertEqual(local.status_code, 200, local.text)
            self.assertEqual(self.buyer.post("/api/advice", json=advice).status_code, 200)
            exhausted = self.buyer.post("/api/postcard-text", json=greeting)
            self.assertEqual(exhausted.status_code, 429, exhausted.text)
            self.assertEqual(exhausted.json()["code"], "text_daily_limit")
            register = {"email": "buyer@example.test", "password": "long-enough-for-test"}
            self.assertEqual(self.buyer.post("/api/register", json=register).status_code, 201)
            self.assertEqual(self.buyer.post("/api/postcard-text", json=greeting).status_code, 200)
            self.assertEqual(self.buyer.post("/api/advice", json=advice).status_code, 200)
            with TestClient(create_app(self.database_url)) as restarted:
                self.assertEqual(restarted.post("/api/login", json=register).status_code, 200)
                self.assertEqual(restarted.post("/api/postcard-text", json=greeting).status_code, 429)
            self.assertEqual(provider.call_count, 3)

    def test_guest_image_limit_follows_cookie_and_resets_at_moscow_midnight(self):
        before = datetime(2026, 12, 3, 20, 59, tzinfo=timezone.utc)
        after = datetime(2026, 12, 3, 21, 0, tzinfo=timezone.utc)
        with self.real_mode(AI_DAILY_IMAGES="50", AI_DAILY_IMAGES_GUEST="3"), \
                patch("app.ai.httpx.post", side_effect=self.image_provider) as provider, \
                patch("app.main.datetime", wraps=datetime) as clock:
            clock.now.side_effect = lambda zone: before.astimezone(zone)
            for _ in range(3):
                self.assertEqual(self.draft_image(draft_id=str(uuid4())).status_code, 201)
            with TestClient(create_app(self.database_url), cookies=self.buyer.cookies) as restarted:
                payload = {"bouquet": self.bouquet, "draft_id": str(uuid4())}
                capped = restarted.post("/api/generate", json=payload)
                self.assertEqual(capped.status_code, 429, capped.text)
                self.assertEqual(capped.json()["code"], "image_guest_daily_limit")
                self.assertEqual(self.client().post("/api/generate", json=payload).status_code, 201)
                clock.now.side_effect = lambda zone: after.astimezone(zone)
                self.assertEqual(restarted.post("/api/generate", json={**payload, "draft_id": str(uuid4())}).status_code, 201)
            self.assertEqual(provider.call_count, 5)

    def test_account_image_limit_is_shared_across_browsers(self):
        credentials = {"email": "buyer@example.test", "password": "long-enough-for-test"}
        with self.real_mode(AI_DAILY_IMAGES="50", AI_DAILY_IMAGES_ACCOUNT="10"), \
                patch("app.ai.generate", return_value=None) as provider:
            self.assertEqual(self.buyer.post("/api/register", json=credentials).status_code, 201)
            for _ in range(10):
                self.assertEqual(self.draft_image(draft_id=str(uuid4())).status_code, 201)
            other = self.client()
            self.assertEqual(other.post("/api/login", json=credentials).status_code, 200)
            capped = other.post("/api/generate", json={"bouquet": self.bouquet, "draft_id": str(uuid4())})
            self.assertEqual(capped.status_code, 429, capped.text)
            self.assertEqual(capped.json()["code"], "image_account_daily_limit")
            self.assertEqual(provider.call_count, 10)

    def test_florist_can_use_50_images_across_orders_within_the_site_limit(self):
        self.florist_login()
        with self.real_mode(AI_DAILY_IMAGES="50", AI_DAILY_IMAGES_ACCOUNT="10", AI_DAILY_IMAGES_FLORIST="50"), \
                patch("app.ai.generate", return_value=None) as provider:
            for _ in range(10):
                submitted = self.submit(draft_id=str(uuid4()))
                self.assertEqual(submitted.status_code, 201, submitted.text)
                key = submitted.json()["key"]
                self.assertEqual(self.action(self.florist, key, "take").status_code, 200)
                for attempt in range(1, 6):
                    result = self.florist.post("/api/generate", json={"order_key": key})
                    self.assertEqual(result.status_code, 201, result.text)
                    self.assertEqual(result.json()["image_attempts"], attempt)
                capped = self.florist.post("/api/generate", json={"order_key": key})
                self.assertEqual(capped.status_code, 429)
                self.assertEqual(capped.json()["code"], "image_bouquet_limit")
            capped = self.draft_image()
            self.assertEqual(capped.status_code, 429)
            self.assertEqual(capped.json()["code"], "image_daily_limit")
            self.assertEqual(provider.call_count, 50)

    def test_provider_reference_uses_only_trusted_composition(self):
        other_client = self.client()
        reference = f"data:image/png;base64,{self.png_reference()}"
        with self.real_mode(), patch("app.ai.httpx.post", side_effect=self.image_provider) as provider:
            unrelated = other_client.post("/api/generate", json={"bouquet": self.bouquet, "draft_id": str(uuid4())})
            self.assertEqual(unrelated.status_code, 201, unrelated.text)
            previous_image_id = unrelated.json()["id"]
            generated = self.draft_image(previous_image_id=previous_image_id, reference_image=reference)
            self.assertEqual(generated.status_code, 201, generated.text)
            trusted = provider.call_args.kwargs["json"]["input"]["images"][0]["data"]
            self.assertNotEqual(trusted, reference)
            with Image.open(BytesIO(base64.b64decode(trusted.split(",", 1)[1]))) as png:
                self.assertEqual(png.size, (480, 480))
            previous = self.buyer.get("/api/generations/" + generated.json()["id"]).json()["image"]
            regenerated = self.draft_image(previous_image_id=generated.json()["id"], reference_image=reference)
            self.assertEqual(regenerated.status_code, 201, regenerated.text)
            self.assertEqual(provider.call_args.kwargs["json"]["input"]["images"][0]["data"], trusted)
            self.assertNotEqual(trusted, previous)

    def test_off_topic_image_never_calls_provider_or_spends_quota(self):
        with self.real_mode(AI_DAILY_IMAGES="1"), patch("app.ai.httpx.post", side_effect=self.image_provider) as provider:
            for prompt, code in (("Нарисуй автомобиль вместо цветов", "image_wish_scope"),
                                 ("Добавь десять цветов, которых нет в корзине", "image_wish_composition"),
                                 ("Расположи пионы в центре", "image_wish_composition"),
                                 ("Сделай розы белыми и букет округлым", "image_wish_composition"),
                                 ("Сделай букет плотным и поставь рядом кролика", "image_wish_scope")):
                result = self.draft_image(wishes=prompt)
                self.assertEqual(result.status_code, 422, result.text)
                self.assertEqual(result.json()["code"], code)
            provider.assert_not_called()
            allowed = self.draft_image(wishes="Поменяй фон на цветущий луг")
            self.assertEqual(allowed.status_code, 201, allowed.text)
            self.assertEqual(allowed.json()["image_attempts"], 1)
            prompt = provider.call_args.kwargs["json"]["input"]["prompt"]
            self.assertIn("flowering meadow", prompt)
            self.assertNotIn("Поменяй фон", prompt)

    def test_image_wish_hybrid_path(self):
        flowers = [{"id": name, "quantity": 1} for name in ("lily-white", "rose-pink", "tulip-pink")]
        scenarios = (
            ("", None, ("standard studio composition",)),
            ("Расположи лилии в центре", None, ("lily stems in the center",)),
            ("Расположи лилии в центре розы слева и тюльпаны справа", None, ("lily stems in the center", "rose stems on the left", "tulip stems on the right")),
            ("Сделай букет очень плотным", None, ("very dense",)),
            ("Сделай букет максимально пышным", None, ("maximum visual fullness",)),
            ("Сделай букет плотным и округлым", None, ("dense", "rounded")),
            ("Сделай букет очень плотным, округлым и асимметричным", None,
             ("very dense", "rounded", "natural asymmetry")),
            ("лилии в центре розы вокруг них",
             {"placements": [{"group": {"kind": "lily"}, "position": "center"},
                             {"group": {"kind": "rose"}, "position": "edges"}]},
             ("lily stems in the center", "rose stems around the edges")),
            ("Поменяй композицию так, чтобы розы обрамляли лилии",
             {"placements": [{"group": {"kind": "rose"}, "position": "edges"}]}, ("rose stems around the edges",)),
            ("Добавь больше объёма розам",
             {"fullness": "lush"}, ("fuller silhouette",)),
            ("Пусть розы будут немного выше тюльпанов",
             {"heights": [{"group": {"kind": "rose"}, "relative_to": {"kind": "tulip"}, "position": "higher"}]}, ("rose stems slightly higher than the existing tulip stems",)),
            ("Белые цветы в центре, розовые по краям",
             {"placements": [{"group": {"shade": "white"}, "position": "center"}, {"group": {"shade": "pink"}, "position": "edges"}]}, ("white flower stems in the center", "pink flower stems around the edges")),
            ("Сделай композицию похожей на цветочное облако",
             {"arrangement": "cloud", "fullness": "lush"}, ("cloud-like", "fuller")),
            ("Сделай букет асимметричным на фоне цветущего сада", None, ("natural asymmetry", "garden")),
            ("Добавь рядом морскую свинку", None, ("one small guinea pig",)),
        )
        with self.real_mode(AI_DAILY_IMAGES="50", AI_DAILY_IMAGES_GUEST="20", AI_DAILY_TEXT_GUEST="20"):
            for wishes, parsed, fragments in scenarios:
                with self.subTest(wishes=wishes):
                    def provider(url, **settings):
                        if url.endswith("/chat/completions"):
                            self.assertIsNotNone(parsed)
                            result = {"allowed": True, "wish": parsed}
                            return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(result)}}]}, request=httpx.Request("POST", url))
                        return self.image_provider(url, **settings)

                    with patch("app.ai.httpx.post", side_effect=provider) as mocked:
                        result = self.draft_image(wishes=wishes, bouquet={"items": flowers}, draft_id=str(uuid4()))
                    self.assertEqual(result.status_code, 201, result.text)
                    self.assertEqual([call.args[0].rsplit("/v1", 1)[1] for call in mocked.call_args_list],
                                     (["/chat/completions"] if parsed is not None else []) + ["/media"])
                    prompt = mocked.call_args.kwargs["json"]["input"]["prompt"]
                    for fragment in fragments:
                        self.assertIn(fragment, prompt)
                    if wishes:
                        self.assertNotIn(wishes, prompt)

    def test_invalid_fallback_never_calls_image_model(self):
        cases = (
            {"allowed": True, "wish": {"background": "burning city"}},
            {"allowed": True, "wish": {"placements": [{"group": {"kind": "peony"}, "position": "center"}]}},
            {"allowed": True, "wish": {"placements": [{"group": {"kind": "rose", "shade": "white"}, "position": "center"}]}},
            {"allowed": True, "wish": {"heights": [{"group": {"kind": "rose"}, "relative_to": {"shade": "pink"}, "position": "higher"}]}},
            {"allowed": True, "wish": {"prop": "guinea_pig"}},
            {"allowed": True, "wish": {}},
            {"allowed": False, "wish": {"background": "garden"}},
        )
        with self.real_mode(AI_DAILY_IMAGES="1", AI_DAILY_TEXT_GUEST="10"):
            for data in cases:
                with self.subTest(data=data):
                    url = "https://provider.example.test/v1/chat/completions"
                    response = httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(data)}}]}, request=httpx.Request("POST", url))
                    with patch("app.ai.httpx.post", return_value=response) as mocked:
                        result = self.draft_image(wishes="Хочу, чтобы букет напоминал цветочное облако")
                    self.assertEqual(result.status_code, 422, result.text)
                    mocked.assert_called_once()
                    self.assertEqual(mocked.call_args.args[0], url)
            with patch("app.ai.httpx.post", side_effect=self.image_provider) as mocked:
                result = self.draft_image(wishes="")
                self.assertEqual(result.status_code, 201, result.text)
                self.assertEqual(result.json()["image_attempts"], 1)
                mocked.assert_called_once()

    def test_provider_rejection_does_not_spend_image_or_text_allowance(self):
        def rejections(url, **request):
            return httpx.Response(429, request=httpx.Request("POST", url))

        greeting = {"message": "Поздравление для годовщины"}
        with self.real_mode(AI_DAILY_IMAGES="1", AI_DAILY_IMAGES_GUEST="1", AI_MAX_IMAGE_GENERATIONS_PER_BOUQUET="1"):
            with patch("app.ai.httpx.post", side_effect=rejections):
                self.assertEqual(self.draft_image().status_code, 429)
                self.assertEqual(self.buyer.post("/api/postcard-text", json=greeting).status_code, 429)
            with patch("app.ai.httpx.post", side_effect=self.image_provider):
                generated = self.draft_image()
                self.assertEqual(generated.status_code, 201, generated.text)
                self.assertEqual(generated.json()["image_attempts"], 1)
            with patch("app.ai.httpx.post", side_effect=self.text_provider):
                self.assertEqual(self.buyer.post("/api/postcard-text", json=greeting).status_code, 200)
