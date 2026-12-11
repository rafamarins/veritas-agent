"""Check the public guide registry and the snapshot used to verify buyer replies."""

import json
from datetime import date
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
ANSWERS = json.loads((ROOT / "src/guide/answers.json").read_text())
REFERENCES = json.loads((ROOT / "sources/references.json").read_text())


def test_all_guide_links_resolve_to_the_catalogue():
    cards = json.loads((ROOT / "src/guide/cards.json").read_text())
    urls = {ref["url"] for ref in REFERENCES}
    assert all(ref["url"].startswith("https://") for ref in REFERENCES)
    assert all(entry["url"] in urls for entry in ANSWERS)
    assert all(link in urls for card in cards for link in card["links"])
    assert all(
        entry["translations"][lang]["question"].strip()
        for entry in ANSWERS
        for lang in ("pt-BR", "es", "zh-Hans")
    )


def test_each_publisher_excerpt_appears_in_the_dated_snapshot():
    path = ROOT / "src/guide/reference-index.json"
    if not path.exists():
        pytest.skip("Run node scripts/index-references.mjs to check the generated index")
    records = {row["id"]: row for row in json.loads(path.read_text())["records"]}
    for ref in REFERENCES:
        if ref.get("kind") == "lookup":
            assert not ref.get("excerpt")
            continue
        record = records[ref["id"]]
        assert date.fromisoformat(record["checkedOn"]).isoformat() == record["checkedOn"]
        assert any(ref["excerpt"] in p["text"] for p in record["passages"]), ref["title"]
