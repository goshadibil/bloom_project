from datetime import datetime
import os
from pathlib import Path
import subprocess
import sys
from zoneinfo import ZoneInfo


def main():
    data = Path("/data")
    if os.environ.get("RAILWAY_PROJECT_ID") and os.environ.get("RAILWAY_VOLUME_MOUNT_PATH") != str(data):
        raise SystemExit("Attach the Railway Volume at /data before starting Bloom.")

    # Railway mounts an empty volume owned by root. Run the server as the image user.
    if os.getuid() == 0:
        os.chown(data, 10001, 10001)
        os.chmod(data, 0o700)
        os.setgroups([])
        os.setgid(10001)
        os.setuid(10001)

    # Разовая подготовка действующего сервиса к защите 4 декабря.
    service = os.environ.get("RAILWAY_SERVICE_NAME", "").replace("_", "").replace("-", "").lower()
    if (os.environ.get("RAILWAY_PROJECT_ID") and service == "bloomproject"
            and os.environ.get("RAILWAY_ENVIRONMENT_NAME") == "production"
            and datetime.now(ZoneInfo("Europe/Moscow")).date().isoformat() == "2026-12-04"):
        reset = subprocess.run([sys.executable, "-m", "app.reset_image_quota", "--database", str(data / "bloom.sqlite"),
                                "--railway-production-once", "--apply"], check=False)
        if reset.returncode == 0:
            subprocess.run([sys.executable, "-m", "app.defense_demo"], env={**os.environ, "AI_MODE": "demo"}, check=False)

    port = os.environ.get("PORT") or "8000"
    os.execv(sys.executable, [sys.executable, "-m", "uvicorn", "app.asgi:app", "--host", "0.0.0.0",
                             "--port", port, "--no-access-log"])


if __name__ == "__main__":
    main()
