"""Load checked publisher passages and reconcile expanded snapshots by URL and date."""

import hashlib
import json
from pathlib import Path

from .search import Document


def publisher_documents(root: Path, references: list[dict], reviewed: dict) -> list[Document]:
    path = root / "src/guide/reference-index.json"
    snapshot = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    records = {r["id"]: r for r in snapshot.get("records", [])}
    fingerprint = hashlib.sha256(
        json.dumps(references, ensure_ascii=False, separators=(",", ":")).encode()
    ).hexdigest()
    same_catalogue = snapshot.get("fingerprint") == fingerprint
    documents = []
    for ref in references:
        if not ref.get("excerpt"):
            continue
        source_id = ref["id"]
        record = records.get(source_id, {})
        checked = ref["checkedOn"]
        passages = record.get("passages", [])
        valid_url = record.get("url", ref["url"] if same_catalogue else None) == ref["url"]
        if (
            valid_url
            and passages
            and passages[0]["text"] == ref["excerpt"]
            and (ref.get("scope") != "excerpt" or record.get("coverage") == "excerpt")
        ):
            date = record["checkedOn"]
            missing = [
                dict(p, checkedOn=checked)
                for p in reviewed.get(source_id, [])
                if not any(p["text"] in row["text"] for row in passages)
            ]
            passages = [*passages, *missing]
        else:
            date = checked
            passages = [{"heading": "", "text": ref["excerpt"]}, *reviewed.get(source_id, [])]
        for i, passage in enumerate(passages):
            documents.append(
                Document(
                    f"{source_id}.{i}",
                    source_id,
                    "reference",
                    ref["publisher"],
                    ref["title"],
                    passage["text"],
                    ref["url"],
                    passage.get("checkedOn", date),
                    passage["heading"],
                    keywords=ref["publisher"] + " " + passage["heading"],
                )
            )
    return documents
