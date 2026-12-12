"""Start Uvicorn only on a loopback socket owned by this launcher."""

import os
import socket
import subprocess
import sys
import time
from collections.abc import Generator
from contextlib import contextmanager
from pathlib import Path

import httpx2
from dotenv import dotenv_values

from .. import ROOT
from .process import Shutdown, child


def environment(root: Path, *, cache: bool) -> dict[str, str]:
    local = {} if cache else dotenv_values(root / "worker/.dev.vars", interpolate=False)
    settings = {
        name: local.get(name, os.environ.get(name, "")) or ""
        for name in ("OLLAMA_URL", "OLLAMA_MODEL", "TYPESAFE_API_KEY")
    }
    if cache:
        settings["TYPESAFE_API_KEY"] = ""
    return {
        **os.environ,
        **settings,
        "VERITAS_DATA_ROOT": str(root),
        "VERITAS_MODEL_PROVIDER": "ollama",
        "VERITAS_REVISION_FILE": os.environ.get("VERITAS_REVISION_FILE", "") if cache else "",
        "OPENAI_AGENTS_DISABLE_TRACING": "1",
        "OPENAI_AGENTS_DONT_LOG_MODEL_DATA": "1",
    }


def wait_ready(process: subprocess.Popen, url: str, shutdown: Shutdown) -> None:
    deadline = time.monotonic() + 30
    with httpx2.Client(trust_env=False, timeout=2) as client:
        while time.monotonic() < deadline:
            shutdown.check()
            if process.poll() is not None:
                raise RuntimeError("Python agent exited during startup.")
            try:
                response = client.get(url + "/health")
            except (httpx2.ConnectError, httpx2.TimeoutException):
                time.sleep(0.05)
                continue
            if response.status_code != 204:
                raise RuntimeError("Python agent failed its health check.")
            return
    raise RuntimeError("Python agent startup timed out.")


@contextmanager
def agent(
    shutdown: Shutdown, *, cache: bool
) -> Generator[tuple[subprocess.Popen, str], None, None]:
    # Keep the port reserved while handing it to Uvicorn. Cache tests run on an ephemeral port.
    with socket.socket() as sock:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind(("127.0.0.1", 0 if cache else 8795))
        url = f"http://127.0.0.1:{sock.getsockname()[1]}"
        args = [
            sys.executable,
            "-m",
            "uvicorn",
            "veritas_agent.server:app",
            "--fd",
            str(sock.fileno()),
            "--no-access-log",
            "--no-use-colors",
            "--log-level",
            "warning" if cache else "info",
        ]
        with child(
            args,
            shutdown,
            cwd=ROOT,
            env=environment(ROOT, cache=cache),
            pass_fds=(sock.fileno(),),
            # Only the launcher should forward Ctrl+C. A second SIGINT forces Uvicorn to abort.
            start_new_session=True,
        ) as process:
            sock.close()
            wait_ready(process, url, shutdown)
            yield process, url
