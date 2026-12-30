"""Playwright uses fresh demo projects and never touches the user's data."""

import signal
from pathlib import Path
from tempfile import TemporaryDirectory

import uvicorn

from app import devices
from app.server import create_app


def stop_test_process(_signum, _frame):
    # Uvicorn re-raises SIGTERM after graceful shutdown. Unwind the temporary
    # directory context instead of letting the OS terminate Python immediately.
    raise SystemExit(0)


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, stop_test_process)
    # Exercise actual pairing on a second socket without exposing tests to the LAN.
    devices.addresses = lambda: {"127.0.0.1": "测试网络"}
    with TemporaryDirectory(prefix="frameweave-e2e-") as tmp:
        uvicorn.run(
            create_app(Path(tmp), device_port=0), host="127.0.0.1", port=8769, log_level="warning"
        )
