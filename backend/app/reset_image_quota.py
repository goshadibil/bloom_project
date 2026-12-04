import argparse
from contextlib import closing
from datetime import datetime
import os
from pathlib import Path
import re
import sqlite3
from time import time

from .db import IMAGE_QUOTA_TIMEZONE


RAILWAY_RESET_DAY = "2026-12-04"
RAILWAY_RESET_ID = "reset_global_image_usage_2026_12_04"


class ImageGenerationInProgress(Exception):
    pass


def moscow_day():
    return datetime.now(IMAGE_QUOTA_TIMEZONE).date().isoformat()


def production_window(day):
    service = re.sub(r"[-_\s]", "", os.environ.get("RAILWAY_SERVICE_NAME", "").casefold())
    return day == RAILWAY_RESET_DAY and os.environ.get("RAILWAY_ENVIRONMENT_NAME") == "production" and service == "bloomproject"


def reset_quota(path, day, *, apply=False, once=None):
    database = path.resolve().as_uri() + ("?mode=rw" if apply else "?mode=ro")
    with closing(sqlite3.connect(database, uri=True)) as db, db:
        if apply:
            db.execute("BEGIN IMMEDIATE")
        if once:
            db.execute("CREATE TABLE IF NOT EXISTS applied_maintenance (id TEXT PRIMARY KEY)")
            if db.execute("SELECT 1 FROM applied_maintenance WHERE id = ?", (once,)).fetchone():
                return None

        row = db.execute("SELECT used FROM daily_quota WHERE day = ? AND quota = 'images'", (day,)).fetchone()
        used = row[0] if row else 0
        if apply and used:
            active = db.execute("SELECT 1 FROM image_usage WHERE lease IS NOT NULL AND lease_expires > ? LIMIT 1", (time(),))
            if active.fetchone():
                raise ImageGenerationInProgress
            db.execute("UPDATE daily_quota SET used = 0 WHERE day = ? AND quota = 'images'", (day,))
        if once:
            db.execute("INSERT INTO applied_maintenance (id) VALUES (?)", (once,))
        return used


def main():
    parser = argparse.ArgumentParser(description="Сброс сегодняшнего глобального счётчика генерации изображений Bloom.")
    parser.add_argument("--database", required=True, type=Path, help="Путь к существующей базе SQLite")
    parser.add_argument("--apply", action="store_true", help="Применить сброс вместо просмотра счётчика")
    parser.add_argument("--railway-production-once", action="store_true", help="Однократный сброс по московской дате для production Railway")
    options = parser.parse_args()
    day = moscow_day()
    if options.railway_production_once and not production_window(day):
        return
    once = RAILWAY_RESET_ID if options.railway_production_once and options.apply else None
    try:
        used = reset_quota(options.database, day, apply=options.apply, once=once)
    except ImageGenerationInProgress:
        parser.exit(1, "Генерация ещё выполняется. Дождитесь её завершения и повторите сброс.\n")
    except sqlite3.Error as error:
        parser.exit(1, f"Не удалось открыть или обновить счётчик SQLite: {error}\n")
    if used is None:
        return
    if once:
        print(f"{used} → 0")
    elif options.apply:
        print(f"{day}, глобальный счётчик изображений: {used} → 0")
    else:
        print(f"{day}, глобальный счётчик изображений: {used}. Для сброса запустите команду с --apply.")


if __name__ == "__main__":
    main()
