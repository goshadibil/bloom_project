from contextlib import contextmanager
from datetime import datetime, timezone
from functools import partial
from hashlib import pbkdf2_hmac, sha256
from pathlib import Path
from threading import Lock
from time import time
from typing import Annotated, Literal
import hmac
import os
import re
import secrets

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import Field
from sqlalchemy import create_engine, delete, select, update
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session as Database

from . import ai
from .catalog import Bouquet, CATALOG, Input, quote
from .db import Base, CatalogEntry, DailyQuota, Generation, Order, Session, User

ROOT = Path(__file__).resolve().parents[2]
load_dotenv(ROOT / ".env")
LIFETIME = 60 * 60 * 24 * 14
KEY = re.compile(r"^[A-Za-z0-9_-]{32,64}$")
Password = Annotated[str, Field(min_length=8, max_length=100)]
Message = Annotated[str, Field(max_length=800)]


class Credentials(Input):
    email: Annotated[str, Field(min_length=3, max_length=160, pattern=r"^[^\s@]+@[^\s@]+\.[^\s@]+$")]
    password: Password


class Advice(Input):
    bouquet: Bouquet
    message: Annotated[str, Field(min_length=1, max_length=800)]
    budget: Annotated[int, Field(ge=1, le=99999999)] | None = None


class Greeting(Input):
    message: Annotated[str, Field(min_length=1, max_length=800)]


class GenerationInput(Input):
    bouquet: Bouquet | None = None
    wishes: Message = ""
    order_key: str | None = None


class Submit(Input):
    bouquet: Bouquet
    image_id: str | None = None
    image_ids: Annotated[list[str], Field(max_length=16)] = Field(default_factory=list)
    comment: Message = ""


class Contact(Input):
    name: Annotated[str, Field(min_length=4, max_length=120)]
    phone: Annotated[str, Field(min_length=7, max_length=28, pattern=r"^[+\d ()-]+$")]
    address: Annotated[str, Field(min_length=5, max_length=200)]


class OrderAction(Input):
    action: Literal["take", "approve", "refuse", "propose", "accept", "request_new", "resend", "checkout", "claim"]
    message: Message = ""
    image_id: str | None = None
    contact: Contact | None = None


def now():
    return datetime.now(timezone.utc).isoformat()


def password_hash(password, salt=None):
    salt = salt or secrets.token_hex(16)
    return salt + "$" + pbkdf2_hmac("sha256", password.encode(), salt.encode(), 240_000).hex()


def token_hash(token):
    return sha256(token.encode()).hexdigest()


def create_app(database_url=None):
    secure = os.getenv("PUBLIC_DEPLOY", "").lower() == "true"
    florist_email = os.getenv("FLORIST_EMAIL", "florist@bloom.test").lower()
    florist_password = os.getenv("FLORIST_PASSWORD") or ("bloom-demo-florist" if not secure else "")
    if secure and (len(florist_password) < 12 or florist_password == "bloom-demo-florist"):
        raise RuntimeError("При PUBLIC_DEPLOY=true задайте уникальный FLORIST_PASSWORD (не менее 12 символов).")
    database_url = database_url or os.getenv("DATABASE_URL", f"sqlite:///{ROOT / 'bloom.sqlite'}")
    engine = create_engine(database_url, connect_args={"check_same_thread": False} if database_url.startswith("sqlite") else {})
    Base.metadata.create_all(engine)
    login_lock = Lock()
    login_usage: dict[str, int] = {}
    attempt_window = 0

    @contextmanager
    def db():
        with Database(engine, expire_on_commit=False) as session:
            yield session

    def authenticate(session, request):
        token = request.cookies.get("bloom_session", "")
        if not KEY.fullmatch(token):
            return None
        record = session.get(Session, token_hash(token))
        user = session.get(User, record.user_id) if record and record.expiry > time() else None
        return user if user and (user.role != "florist" or user.email == florist_email) else None

    def require_role(user, role):
        if not user:
            raise HTTPException(401, "Войдите в аккаунт.")
        if user.role != role:
            raise HTTPException(403, "Этот раздел доступен другой роли.")

    def write_cookie(response, name, value):
        response.set_cookie(name, value, max_age=LIFETIME, httponly=True, secure=secure, samesite="strict")

    def visitor(request, response):
        token = request.cookies.get("bloom_draft", "")
        if not KEY.fullmatch(token):
            token = secrets.token_urlsafe(27)
            write_cookie(response, "bloom_draft", token)
        return token_hash(token)

    def start_session(session, response, user):
        token = secrets.token_urlsafe(32)
        session.add(Session(digest=token_hash(token), user_id=user.id, expiry=int(time()) + LIFETIME))
        session.commit()
        write_cookie(response, "bloom_session", token)
        return {"email": user.email, "role": user.role}

    def generation_data(item, include_image=False):
        result = {"id": item.id, "snapshot": item.snapshot, "mode": item.mode, "wishes": item.wishes, "created": item.created, "has_image": bool(item.image)}
        if include_image:
            result["image"] = item.image
        return result

    def order_data(session, order, include_details=True, *, show_contact=True):
        result = {
            "key": order.key, "number": order.number, "status": order.status, "snapshot": order.snapshot,
            "created": order.created, "active_image": order.active_image, "proposal_image": order.proposal_image,
        }
        if include_details:
            ids = set(order.images + [order.active_image, order.proposal_image]) - {None}
            result.update({
                "comment": order.comment, "history": order.history, "contact": order.contact if show_contact else None,
                "claimed": order.owner is not None, "images": [generation_data(item) for item in
                session.scalars(select(Generation).where(Generation.id.in_(ids)).order_by(Generation.created.desc()))],
            })
        return result

    def get_order(session, key, user):
        order = session.get(Order, key) if KEY.fullmatch(key) else None
        if not order or (order.owner is not None and (not user or user.role != "florist" and user.id != order.owner)):
            raise HTTPException(404, "Заявка не найдена или для неё нужен вход.")
        return order

    def get_image(session, image_id, *, owner, order=None):
        image = session.get(Generation, image_id)
        shared = order and image and (image.id in order.images or image.order_key == order.key)
        personal = image and image.owner == owner and image.order_key is None
        if not image or not (shared or personal):
            raise HTTPException(404, "Визуализация не найдена.")
        return image

    def reserve_quota(kind, *, request=None):
        if ai.mode() != "real":
            return
        if kind == "image":
            quotas = [("images", int(os.getenv("AI_DAILY_IMAGES", "8")))]
            message = "Дневной лимит генераций исчерпан. Можно отправить предпросмотр."
        else:
            address = request.client.host if request.client else "unknown"
            quotas = [("text", int(os.getenv("AI_DAILY_TEXT_LIMIT", "40"))),
                      ("text:" + token_hash(address), int(os.getenv("AI_DAILY_TEXT_PER_IP", "20")))]
            message = "Дневной лимит запросов консультанту исчерпан. Конструктор доступен."
        day = now()[:10]
        with db() as session:
            for key, limit in quotas:
                if limit < 1:
                    raise HTTPException(429, message)
                statement = insert(DailyQuota).values(day=day, quota=key, used=1)
                statement = statement.on_conflict_do_update(
                    index_elements=["day", "quota"], set_={"used": DailyQuota.used + 1},
                    where=DailyQuota.used < limit,
                )
                if session.execute(statement).rowcount != 1:
                    raise HTTPException(429, message)
            session.commit()

    with db() as session:
        entries = [
            {"category": category, "id": item["id"], "position": position, "attributes": item}
            for category, items in CATALOG.items() for position, item in enumerate(items)
        ]
        session.execute(insert(CatalogEntry).on_conflict_do_nothing(), entries)
        florist = session.scalar(select(User).where(User.email == florist_email))
        if florist is None:
            session.add(User(email=florist_email, password=password_hash(florist_password), role="florist"))
        elif florist.role != "florist":
            raise RuntimeError("FLORIST_EMAIL уже используется покупателем. Укажите другой адрес.")
        elif not hmac.compare_digest(florist.password, password_hash(florist_password, florist.password.split("$")[0])):
            florist.password = password_hash(florist_password)
            session.execute(delete(Session).where(Session.user_id == florist.id))
        session.commit()
        stored_catalog = {category: [] for category in CATALOG}
        for entry in session.scalars(select(CatalogEntry).order_by(CatalogEntry.position)):
            stored_catalog[entry.category].append(entry.attributes)
    quote_current = partial(quote, catalog=stored_catalog)

    app = FastAPI(title="Bloom Studio", version="1.0", description="API конструктора букетов и согласования заявок")

    @app.middleware("http")
    async def security_headers(request, call_next):
        response = await call_next(request)
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["X-Content-Type-Options"] = "nosniff"
        if request.url.path.startswith("/api"):
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.exception_handler(RequestValidationError)
    async def invalid_input(request, exc):
        return JSONResponse(status_code=422, content={"detail": "Проверьте заполнение полей и допустимые значения."})

    @app.get("/api/catalog")
    def catalog(request: Request, response: Response):
        visitor(request, response)
        return {"catalog": stored_catalog, "mode": ai.mode(), "max_stems": 51}

    @app.post("/api/quote")
    def calculate(bouquet: Bouquet):
        return quote_current(bouquet)

    @app.post("/api/advice")
    def consult(payload: Advice, request: Request):
        quote_current(payload.bouquet)
        reserve_quota("text", request=request)
        budget = ai.budget_from(payload.message) or payload.budget
        message, proposal = ai.advice(payload.bouquet, payload.message, budget, catalog=stored_catalog)
        return {"mode": ai.mode(), "message": message, "budget": budget, "bouquet": proposal}

    @app.post("/api/postcard-text")
    def postcard(payload: Greeting, request: Request):
        reserve_quota("text", request=request)
        return {"text": ai.postcard_text(payload.message), "mode": ai.mode()}

    @app.post("/api/register", status_code=201)
    def register(payload: Credentials, response: Response):
        with db() as session:
            user = User(email=payload.email.lower(), password=password_hash(payload.password), role="buyer")
            session.add(user)
            try:
                session.flush()
            except IntegrityError:
                raise HTTPException(409, "Аккаунт с таким адресом уже существует.") from None
            return start_session(session, response, user)

    @app.post("/api/login")
    def login(payload: Credentials, request: Request, response: Response):
        nonlocal attempt_window
        address = request.client.host if request.client else "unknown"
        window = int(time()) // 900
        with login_lock:
            if window != attempt_window:
                login_usage.clear()
                attempt_window = window
            login_usage[address] = login_usage.get(address, 0) + 1
            if login_usage[address] > 45:
                raise HTTPException(429, "Слишком много попыток. Попробуйте позже.")
        with db() as session:
            user = session.scalar(select(User).where(User.email == payload.email.lower()))
            salt = user.password.split("$")[0] if user else "0" * 32
            calculated = password_hash(payload.password, salt)
            if not user or not hmac.compare_digest(calculated, user.password) or (user.role == "florist" and user.email != florist_email):
                raise HTTPException(401, "Проверьте почту и пароль.")
            return start_session(session, response, user)

    @app.get("/api/me")
    def me(request: Request):
        with db() as session:
            user = authenticate(session, request)
            return {"email": user.email, "role": user.role} if user else None

    @app.post("/api/logout")
    def logout(request: Request, response: Response):
        with db() as session:
            record = session.get(Session, token_hash(request.cookies.get("bloom_session", "")))
            if record:
                session.delete(record)
                session.commit()
        response.delete_cookie("bloom_session", secure=secure, samesite="strict")
        return {"ok": True}

    @app.post("/api/generate", status_code=201)
    def generate(payload: GenerationInput, request: Request, response: Response):
        owner = visitor(request, response)
        with db() as session:
            order = get_order(session, payload.order_key, authenticate(session, request)) if payload.order_key else None
            if order:
                user = authenticate(session, request)
                allowed = {"review", "changes", "proposed"} if user and user.role == "florist" else {"changes", "proposed"}
                if order.status not in allowed:
                    raise HTTPException(409, "На этом этапе нельзя изменить визуализацию.")
                snapshot = order.snapshot
            elif payload.bouquet:
                snapshot = quote_current(payload.bouquet, required=True)
            else:
                raise HTTPException(422, "Добавьте цветы перед генерацией.")
        current_mode = ai.mode()
        reserve_quota("image")
        image = ai.generate(snapshot, payload.wishes)
        with db() as session:
            item = Generation(
                id=secrets.token_urlsafe(24), owner=owner, order_key=order.key if order else None,
                snapshot=snapshot, mode=current_mode, image=image, wishes=payload.wishes, created=now(),
            )
            session.add(item)
            session.commit()
            return generation_data(item)

    @app.get("/api/generations/{image_id}")
    def read_image(image_id: str, request: Request, response: Response, order_key: str | None = None):
        owner = visitor(request, response)
        with db() as session:
            order = get_order(session, order_key, authenticate(session, request)) if order_key else None
            item = get_image(session, image_id, owner=owner, order=order)
            if order and item.id not in order.images and item.owner != owner:
                raise HTTPException(404, "Визуализация ещё не отправлена.")
            return generation_data(item, include_image=True)

    @app.post("/api/orders", status_code=201)
    def submit(payload: Submit, request: Request, response: Response):
        snapshot = quote_current(payload.bouquet, required=True)
        owner = visitor(request, response)
        image_ids = list(dict.fromkeys(payload.image_ids + ([payload.image_id] if payload.image_id else [])))
        with db() as session:
            for image_id in image_ids:
                image = get_image(session, image_id, owner=owner)
                if image.snapshot != snapshot:
                    raise HTTPException(422, "Изображение относится к другому составу. Выберите актуальный предпросмотр.")
            created = now()
            order = Order(
                key=secrets.token_urlsafe(32), number=secrets.token_hex(5).upper(), snapshot=snapshot,
                status="submitted", active_image=payload.image_id, images=image_ids, comment=payload.comment,
                created=created, history=[{"status": "submitted", "message": payload.comment, "at": created, "role": "buyer"}],
            )
            session.add(order)
            session.commit()
            return order_data(session, order)

    @app.get("/api/orders/{order_key}")
    def get(order_key: str, request: Request):
        with db() as session:
            user = authenticate(session, request)
            return order_data(session, get_order(session, order_key, user), show_contact=not user or user.role != "florist")

    @app.get("/api/florist/orders")
    def florist_orders(request: Request):
        with db() as session:
            require_role(authenticate(session, request), "florist")
            return [order_data(session, order, False) for order in session.scalars(select(Order).order_by(Order.created.desc()).limit(100))]

    @app.get("/api/my-orders")
    def my_orders(request: Request):
        with db() as session:
            user = authenticate(session, request)
            require_role(user, "buyer")
            return [order_data(session, order, False) for order in session.scalars(select(Order).where(Order.owner == user.id).order_by(Order.created.desc()))]

    florist_actions = {
        "take": ({"submitted"}, "review"), "approve": ({"review", "changes"}, "approved"),
        "refuse": ({"review", "changes"}, "changes"), "propose": ({"review", "changes"}, "proposed"),
    }
    buyer_actions = {
        "accept": ({"proposed"}, "approved"), "request_new": ({"proposed", "changes"}, "review"),
        "resend": ({"proposed", "changes"}, "review"), "checkout": ({"approved"}, "completed"),
        "claim": ({"completed"}, "completed"),
    }

    @app.post("/api/orders/{order_key}/action")
    def action(order_key: str, payload: OrderAction, request: Request, response: Response):
        owner = visitor(request, response)
        with db() as session:
            user = authenticate(session, request)
            order = get_order(session, order_key, user)
            action_name = payload.action
            florist_action = action_name in florist_actions
            allowed_status, status = (florist_actions if florist_action else buyer_actions)[action_name]
            if florist_action:
                require_role(user, "florist")
                if action_name != "take" and order.florist != user.id:
                    raise HTTPException(403, "Сначала возьмите заявку в работу.")
            elif user and user.role == "florist":
                raise HTTPException(403, "Это действие выполняет покупатель.")
            if order.status not in allowed_status:
                raise HTTPException(409, "Действие недоступно для текущего статуса. Обновите заявку.")

            changes = {"status": status, "version": order.version + 1}
            if action_name == "take":
                changes["florist"] = user.id
            if action_name in {"propose", "refuse"} and not payload.message:
                raise HTTPException(422, "Добавьте комментарий для покупателя.")
            if action_name in {"propose", "resend"} and payload.image_id:
                image = get_image(session, payload.image_id, owner=owner, order=order)
                if image.snapshot != order.snapshot:
                    raise HTTPException(422, "Визуализация относится к другому составу.")
                changes["images"] = list(dict.fromkeys(order.images + [image.id]))
            if action_name == "propose":
                changes["proposal_image"] = payload.image_id
            if action_name == "resend":
                changes.update(active_image=payload.image_id, proposal_image=None)
            if action_name == "accept":
                changes.update(active_image=order.proposal_image, proposal_image=None)
            if action_name == "request_new":
                changes["proposal_image"] = None
            if action_name == "checkout":
                if not payload.contact or len(re.sub(r"\D", "", payload.contact.phone)) < 7:
                    raise HTTPException(422, "Заполните ФИО, телефон и адрес.")
                changes["contact"] = payload.contact.model_dump()
                if user and user.role == "buyer":
                    changes["owner"] = user.id
            if action_name == "claim":
                require_role(user, "buyer")
                if order.owner == user.id:
                    return order_data(session, order)
                if order.owner is not None:
                    raise HTTPException(409, "Этот заказ уже привязан к аккаунту.")
                changes["owner"] = user.id

            changes["history"] = order.history + [{
                "at": now(), "status": status, "action": action_name, "message": payload.message,
                "role": "florist" if florist_action else "buyer",
            }]
            result = session.execute(update(Order).where(Order.key == order_key, Order.version == order.version).values(**changes))
            if result.rowcount != 1:
                raise HTTPException(409, "Заявка изменилась. Обновите страницу.")
            session.commit()
            session.refresh(order)
            return order_data(session, order, show_contact=not florist_action)

    frontend = Path(os.getenv("FRONTEND_DIST", str(ROOT / "frontend" / "dist")))
    if (frontend / "index.html").is_file():
        app.mount("/assets", StaticFiles(directory=frontend / "assets"), name="assets")
        if (frontend / "media").is_dir():
            app.mount("/media", StaticFiles(directory=frontend / "media"), name="media")

        @app.get("/", include_in_schema=False)
        def site():
            return FileResponse(frontend / "index.html")

    return app
