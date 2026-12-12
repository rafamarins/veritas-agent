"""Run the local preview, an isolated cache fixture or a hosted Wrangler command."""

import select
import signal
import sys

import httpx2

from .. import ROOT
from . import wrangler
from .agent import agent
from .process import Shutdown


def main(command: str, args: list[str]) -> int:
    shutdown = Shutdown()
    for sig in (signal.SIGINT, signal.SIGTERM):
        signal.signal(sig, shutdown.request)
    if command in ("dev", "deploy"):
        with wrangler.hosted_config(ROOT / "worker", command) as path:
            return wrangler.run(ROOT / "worker", [command, "--config", str(path), *args], shutdown)
    if command not in ("local", "cache"):
        raise ValueError("Use local, cache, dev or deploy.")
    with agent(shutdown, cache=command == "cache") as (sidecar, url):
        if command == "local":
            return wrangler.run(ROOT / "pages", wrangler.PAGES + args, shutdown, sidecar)

        # The Node harness holds stdin open for the lifetime of its temporary Worker.
        print(url, flush=True)
        while not select.select([sys.stdin], [], [], 0.1)[0]:
            shutdown.check()
            if sidecar.poll() is not None:
                raise RuntimeError("Python agent exited during cache evaluation.")
        return 0


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else "", sys.argv[2:]))
    except (OSError, ValueError, RuntimeError, httpx2.HTTPError) as error:
        sys.exit(str(error))
