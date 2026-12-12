"""Emit the local policy bundle before building or testing the Worker."""

import json

from veritas_agent.ingestion.snapshot import read_snapshot, write_json

from .. import ROOT
from . import build_policy


def main() -> None:
    guide = ROOT / "src/guide"
    answers = json.loads((guide / "answers.json").read_text(encoding="utf-8"))
    policy = build_policy({entry["id"] for entry in answers})
    target = guide / "edge-policy.json"
    if read_snapshot(target) != policy:
        write_json(target, policy, mode=0o644)


if __name__ == "__main__":
    main()
