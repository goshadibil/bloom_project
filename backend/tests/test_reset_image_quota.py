from contextlib import redirect_stdout
from datetime import datetime
from io import StringIO
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
from time import time
import unittest
from unittest.mock import patch
from zoneinfo import ZoneInfo


class ResetImageQuota(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.database = Path(temp.name) / "test.sqlite"
        today = datetime.now(ZoneInfo("Europe/Moscow")).date().isoformat()
        self.rows = [(today, "images", 8), (today, "images:account:1", 4), (today, "text:account:1", 5), ("2000-01-01", "images", 6)]
        with sqlite3.connect(self.database) as db:
            db.execute("CREATE TABLE daily_quota(day TEXT, quota TEXT, used INTEGER, PRIMARY KEY(day, quota))")
            db.execute("CREATE TABLE image_usage(lease TEXT, lease_expires INTEGER)")
            db.executemany("INSERT INTO daily_quota VALUES (?, ?, ?)", self.rows)

    def run_reset(self, *args):
        return subprocess.run(
            [sys.executable, "-m", "app.reset_image_quota", "--database", str(self.database), *args],
            check=False, capture_output=True, text=True,
        )

    def quota(self):
        with sqlite3.connect(self.database) as db:
            return db.execute("SELECT day, quota, used FROM daily_quota ORDER BY day DESC, quota").fetchall()

    def test_only_applied_reset_zeroes_only_today_global_image_usage(self):
        dry_run = self.run_reset()
        self.assertEqual(dry_run.returncode, 0, dry_run.stderr)
        self.assertEqual(self.quota(), self.rows)
        applied = self.run_reset("--apply")
        self.assertEqual(applied.returncode, 0, applied.stderr)
        self.assertEqual(self.quota(), [(*self.rows[0][:2], 0), *self.rows[1:]])

    def test_reset_waits_for_in_flight_provider_attempt(self):
        with sqlite3.connect(self.database) as db:
            db.execute("INSERT INTO image_usage VALUES ('lease', ?)", (int(time()) + 300,))
        result = self.run_reset("--apply")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Генерация ещё выполняется", result.stderr)
        self.assertEqual(self.quota(), self.rows)

    def test_railway_reset_is_date_and_environment_scoped_and_only_runs_once(self):
        from app.reset_image_quota import main

        command = ["reset_image_quota", "--database", str(self.database), "--railway-production-once", "--apply"]
        env = {"RAILWAY_ENVIRONMENT_NAME": "production", "RAILWAY_SERVICE_NAME": "bloom_project"}
        target_day = "2026-12-04"
        with sqlite3.connect(self.database) as db:
            db.execute("INSERT OR REPLACE INTO daily_quota VALUES (?, 'images', 8)", (target_day,))
        with patch("sys.argv", command), patch.dict("os.environ", env), redirect_stdout(StringIO()) as lines:
            with patch("app.reset_image_quota.moscow_day", return_value="2026-12-05"):
                main()
            self.assertIn((target_day, "images", 8), self.quota())
            with patch("app.reset_image_quota.moscow_day", return_value=target_day):
                with patch.dict("os.environ", {"RAILWAY_ENVIRONMENT_NAME": "staging"}):
                    main()
                self.assertIn((target_day, "images", 8), self.quota())
                main()
                self.assertIn((target_day, "images", 0), self.quota())
                with sqlite3.connect(self.database) as db:
                    db.execute("UPDATE daily_quota SET used=2 WHERE day=? AND quota='images'", (target_day,))
                main()
        self.assertIn((target_day, "images", 2), self.quota())
        self.assertEqual(lines.getvalue().strip(), "8 → 0")
