import os
from pathlib import Path
import sys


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

    port = os.environ.get("PORT") or "8000"
    os.execv(sys.executable, [sys.executable, "-m", "uvicorn", "app.asgi:app", "--host", "0.0.0.0",
                             "--port", port, "--no-access-log"])


if __name__ == "__main__":
    main()
