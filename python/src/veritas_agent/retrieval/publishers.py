"""Load checked publisher passages and reconcile expanded snapshots by URL and date."""

from pathlib import Path

from ..ingestion.snapshot import read_snapshot, reconcile
from .search import Document


def publisher_documents(root: Path, references: list[dict], reviewed: dict) -> list[Document]:
    path = root / "src/guide/reference-index.json"
    snapshot = reconcile(references, reviewed, read_snapshot(path))
    by_id = {ref["id"]: ref for ref in references}
    documents = []
    for record in snapshot["records"]:
        source_id = record["id"]
        ref = by_id[source_id]
        for i, passage in enumerate(record["passages"]):
            documents.append(
                Document(
                    f"{source_id}.{i}",
                    source_id,
                    "reference",
                    ref["publisher"],
                    ref["title"],
                    passage["text"],
                    ref["url"],
                    passage.get("checkedOn", record["checkedOn"]),
                    passage["heading"],
                    keywords=ref["publisher"] + " " + passage["heading"],
                )
            )
    return documents
