"""Launch Pages locally or prepare the account-specific hosted Worker configuration."""

import json
import os
import subprocess
import time
from collections.abc import Generator
from contextlib import contextmanager
from pathlib import Path
from tempfile import NamedTemporaryFile

from .. import ROOT
from .process import Shutdown, child

CLI = ["node", str(ROOT / "node_modules/wrangler/bin/wrangler.js")]
PAGES = [
    "pages",
    "dev",
    "-c",
    "wrangler.jsonc",
    "-c",
    "../worker/wrangler.local.jsonc",
    "--ip",
    "127.0.0.1",
    "--port",
    "8794",
]


@contextmanager
def hosted_config(directory: Path, command: str) -> Generator[Path, None, None]:
    service = os.environ.get("VERITAS_VPC_SERVICE_ID", "").strip()
    if not service or "$" in service:
        raise ValueError("Set VERITAS_VPC_SERVICE_ID to the registered VPC service ID.")
    config = json.loads((directory / "wrangler.jsonc").read_text(encoding="utf-8"))
    binding = next(b for b in config["vpc_services"] if b["binding"] == "PYTHON_AGENT")
    binding["service_id"] = service
    if command == "dev":
        binding["remote"] = True
    # Relative entry points and asset paths must resolve beside the original config.
    with NamedTemporaryFile(
        mode="w", encoding="utf-8", dir=directory, prefix=".deploy-", suffix=".jsonc"
    ) as file:
        json.dump(config, file)
        file.flush()
        yield Path(file.name)


def run(
    directory: Path, args: list[str], shutdown: Shutdown, sidecar: subprocess.Popen | None = None
) -> int:
    with child(CLI + args, shutdown, cwd=directory) as process:
        while process.poll() is None:
            shutdown.check()
            if sidecar is not None and sidecar.poll() is not None:
                raise RuntimeError("Python agent exited during preview.")
            time.sleep(0.1)
        return process.returncode if process.returncode >= 0 else 128 - process.returncode
