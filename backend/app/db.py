from sqlalchemy import ForeignKey, JSON, Text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


class CatalogEntry(Base):
    __tablename__ = "catalog_entries"
    category: Mapped[str] = mapped_column(primary_key=True)
    id: Mapped[str] = mapped_column(primary_key=True)
    position: Mapped[int]
    attributes: Mapped[dict] = mapped_column(JSON)


class DailyQuota(Base):
    __tablename__ = "daily_quota"
    day: Mapped[str] = mapped_column(primary_key=True)
    quota: Mapped[str] = mapped_column(primary_key=True)
    used: Mapped[int]


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(unique=True)
    password: Mapped[str]
    role: Mapped[str]


class Session(Base):
    __tablename__ = "sessions"
    digest: Mapped[str] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    expiry: Mapped[int]


class Generation(Base):
    __tablename__ = "generations"
    id: Mapped[str] = mapped_column(primary_key=True)
    owner: Mapped[str]
    order_key: Mapped[str | None]
    snapshot: Mapped[dict] = mapped_column(JSON)
    mode: Mapped[str]
    image: Mapped[str | None] = mapped_column(Text)
    wishes: Mapped[str]
    created: Mapped[str]


class Order(Base):
    __tablename__ = "orders"
    key: Mapped[str] = mapped_column(primary_key=True)
    number: Mapped[str] = mapped_column(unique=True)
    owner: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    florist: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    snapshot: Mapped[dict] = mapped_column(JSON)
    status: Mapped[str] = mapped_column(index=True)
    version: Mapped[int] = mapped_column(default=0)
    active_image: Mapped[str | None] = mapped_column(ForeignKey("generations.id"))
    proposal_image: Mapped[str | None] = mapped_column(ForeignKey("generations.id"))
    images: Mapped[list] = mapped_column(JSON)
    history: Mapped[list] = mapped_column(JSON)
    comment: Mapped[str]
    contact: Mapped[dict | None] = mapped_column(JSON)
    created: Mapped[str]
