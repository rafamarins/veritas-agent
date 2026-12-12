"""Reconcile reviewed quotations with previously verified publisher snapshots."""

import hashlib
import json
from pathlib import Path
from tempfile import NamedTemporaryFile


def fingerprint(references: list[dict]) -> str:
    # Keep compatibility with legacy snapshots hashed using JSON.stringify.
    data = json.dumps(references, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(data.encode()).hexdigest()


def read_snapshot(path: Path) -> dict:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}


def seed(ref: dict, reviewed: dict) -> dict:
    return {
        "id": ref["id"],
        "url": ref["url"],
        "checkedOn": ref["checkedOn"],
        "coverage": "excerpt",
        "passages": [{"heading": "", "text": ref["excerpt"]}, *reviewed.get(ref["id"], [])],
    }


def reconcile(references: list[dict], reviewed: dict, previous: dict) -> dict:
    digest = fingerprint(references)
    same_catalogue = previous.get("fingerprint") == digest
    prior = {r["id"]: r for r in previous.get("records", [])}
    records = []
    for ref in references:
        if not ref.get("excerpt"):
            continue
        old = prior.get(ref["id"], {})
        passages = old.get("passages", [])
        # A legacy record without a URL can only be reused with an identical catalogue.
        url = old.get("url", ref["url"] if same_catalogue else None)
        if (
            url != ref["url"]
            or not passages
            or passages[0]["text"] != ref["excerpt"]
            or (ref.get("scope") == "excerpt" and old.get("coverage") != "excerpt")
        ):
            records.append(seed(ref, reviewed))
            continue
        additions = [
            dict(p, checkedOn=ref["checkedOn"])
            for p in reviewed.get(ref["id"], [])
            if not any(p["text"] in row["text"] for row in passages)
        ]
        records.append({**old, "url": ref["url"], "passages": [*passages, *additions]})
    return {"fingerprint": digest, "records": records}


def write_json(path: Path, data: dict, *, indent: int | None = None, mode: int = 0o600) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = None
    try:
        with NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=path.parent,
            prefix=path.name + ".",
            suffix=".tmp",
            delete=False,
        ) as stream:
            temp = Path(stream.name)
            json.dump(
                data,
                stream,
                ensure_ascii=False,
                indent=indent,
                separators=None if indent else (",", ":"),
            )
            stream.write("\n")
        temp.chmod(mode)
        temp.replace(path)
    finally:
        if temp:
            temp.unlink(missing_ok=True)
