"""Build the local reference index from checked public sources."""

import argparse
import asyncio
import json
from datetime import UTC, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from .snapshot import read_snapshot, reconcile, write_json


def build(root: Path, *, refresh: bool = False) -> None:
    started = datetime.now(UTC)
    references = json.loads((root / "sources/references.json").read_text(encoding="utf-8"))
    reviewed = json.loads((root / "sources/reviewed-passages.json").read_text(encoding="utf-8"))
    target = root / "src/guide/reference-index.json"
    previous = read_snapshot(target)
    snapshot = reconcile(references, reviewed, previous)
    if not refresh and snapshot == previous:
        return
    sources = []
    if refresh:
        from .refresh import refresh as refresh_sources

        today = started.astimezone(ZoneInfo("Pacific/Auckland")).date().isoformat()
        sources = asyncio.run(refresh_sources(references, reviewed, previous, snapshot, today))
    # Docker copies the public index as root and serves it as an unprivileged user.
    write_json(target, snapshot, mode=0o644)
    if refresh:
        report = {
            "startedAt": started.isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            "sources": sources,
        }
        write_json(root / "test-results/source-refresh.json", report, indent=2)
        matched = sum(s["status"] == "refreshed" for s in sources)
        print(f"Matched reviewed text on {matched} of {len(sources)} pages.")
        print("Report: test-results/source-refresh.json")
    records = snapshot["records"]
    passages = sum(len(r["passages"]) for r in records)
    print(
        f"{len(records)} cited pages, {passages} searchable passages, {len(references) - len(records)} lookup links."
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--refresh", action="store_true", help="Recheck reviewed passages with publishers"
    )
    build(Path(__file__).resolve().parents[4], refresh=parser.parse_args().refresh)
