"""Exercise the cache harness startup handshake against a real local ASGI service."""

import os
import select
import signal
import subprocess
import sys
from urllib.parse import urlsplit

import httpx2
import pytest

from veritas_tools import ROOT

COMMAND = [sys.executable, "-m", "veritas_tools.launch", "cache"]


@pytest.mark.parametrize("stop", ["stdin", "terminate", "interrupt"])
def test_cache_agent_reports_health_and_releases_the_port(stop):
    env = {**os.environ, "OLLAMA_URL": "", "VERITAS_REVISION_FILE": ""}
    with subprocess.Popen(
        COMMAND,
        cwd=ROOT / "python",
        env=env,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        start_new_session=True,
        text=True,
    ) as process:
        try:
            assert select.select([process.stdout], [], [], 35)[0]
            origin = process.stdout.readline().strip()
            assert urlsplit(origin).hostname == "127.0.0.1"
            with httpx2.Client(timeout=2, trust_env=False) as client:
                assert client.get(origin + "/health").status_code == 204
                if stop == "stdin":
                    process.stdin.close()
                    assert process.wait(timeout=8) == 0
                elif stop == "interrupt":
                    # Ctrl+C is delivered to the entire foreground process group.
                    os.killpg(process.pid, signal.SIGINT)
                    assert process.wait(timeout=8) == 130
                    assert "Traceback" not in process.stderr.read()
                else:
                    process.terminate()
                    assert process.wait(timeout=8) == 143
                with pytest.raises(httpx2.ConnectError):
                    client.get(origin + "/health")
        finally:
            if process.poll() is None:
                process.terminate()


def test_broken_revision_does_not_report_ready(tmp_path):
    revision = tmp_path / "bad-revision"
    revision.write_text("invalid")
    result = subprocess.run(
        COMMAND,
        cwd=ROOT / "python",
        env={**os.environ, "OLLAMA_URL": "", "VERITAS_REVISION_FILE": str(revision)},
        capture_output=True,
        check=False,
        timeout=35,
    )
    assert result.returncode != 0
    assert not result.stdout
    assert b"Python agent exited during startup" in result.stderr
