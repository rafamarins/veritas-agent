"""Check fallback and publisher provenance without contacting external sites."""

import hashlib
import json
from datetime import datetime
from zoneinfo import ZoneInfo

import httpx2
import pytest

from veritas_agent.ingestion.__main__ import build
from veritas_agent.ingestion.snapshot import reconcile, write_json

EXCERPT = "Verified wording from this publisher’s page."
EXTRA = {"heading": "More", "text": "Expanded text from the previously verified URL."}


def reference(key):
    return {
        "id": key,
        "title": key,
        "url": f"https://fixture.invalid/{key}",
        "excerpt": EXCERPT,
        "checkedOn": "2026-01-01",
    }


def test_failed_refresh_after_catalogue_edits(tmp_path, monkeypatch):
    first, second = reference("unchanged"), reference("repointed")
    lookup = {"id": "lookup", "kind": "lookup", "title": "Original lookup title"}
    catalogue = [first, second, lookup]
    digest = hashlib.sha256(
        json.dumps(catalogue, separators=(",", ":"), ensure_ascii=False).encode()
    ).hexdigest()
    records = [
        {
            "id": ref["id"],
            "checkedOn": "2026-10-01",
            "coverage": "article",
            "passages": [{"heading": "", "text": EXCERPT}, EXTRA],
        }
        for ref in (first, second)
    ]
    path = tmp_path / "src/guide/reference-index.json"
    refs = tmp_path / "sources/references.json"
    write_json(path, {"fingerprint": digest, "records": records})
    write_json(tmp_path / "sources/reviewed-passages.json", {})
    refs.write_text(json.dumps(catalogue))
    build(tmp_path)
    prior_mtime = path.stat().st_mtime_ns
    build(tmp_path)
    assert path.stat().st_mtime_ns == prior_mtime

    second["url"] = "https://fixture.invalid/replacement"
    lookup["title"] = "Updated lookup title"
    refs.write_text(json.dumps(catalogue))

    async def offline(client, url):
        return httpx2.Response(503, request=httpx2.Request("GET", url))

    monkeypatch.setattr(httpx2.AsyncClient, "get", offline)
    build(tmp_path, refresh=True)
    saved = json.loads(path.read_text())["records"]
    assert saved[0] == {**records[0], "url": first["url"]}
    assert saved[1] == {
        "id": second["id"],
        "url": second["url"],
        "checkedOn": second["checkedOn"],
        "coverage": "excerpt",
        "passages": [{"heading": "", "text": EXCERPT}],
    }
    report = json.loads((tmp_path / "test-results/source-refresh.json").read_text())
    assert [
        (s["status"], s["previousCheckedOn"], s["checkedOn"], s["passagesChanged"])
        for s in report["sources"]
    ] == [
        ("fetch-failed", "2026-10-01", "2026-10-01", False),
        ("fetch-failed", "2026-10-01", "2026-01-01", True),
    ]


def test_refresh_verifies_every_passage_and_isolates_malformed_sources(tmp_path, monkeypatch):
    sources = [reference(key) for key in ("article", "excerpt", "missing", "broken")]
    sources[1]["scope"] = "excerpt"
    reviewed = {ref["id"]: [EXTRA] for ref in sources}
    write_json(tmp_path / "sources/reviewed-passages.json", reviewed)
    (tmp_path / "sources/references.json").write_text(json.dumps(sources))

    async def fetch(client, url):
        body = (
            f"<article><h1>Guide</h1><p>{EXCERPT}</p><h2>More</h2><p>{EXTRA['text']}</p></article>"
        )
        if url.endswith("missing"):
            body = body.replace(EXTRA["text"], "")
        if url.endswith("broken"):
            body = "%PDF-1.7 damaged"
        return httpx2.Response(200, text=body, request=httpx2.Request("GET", url))

    monkeypatch.setattr(httpx2.AsyncClient, "get", fetch)
    build(tmp_path, refresh=True)
    report = json.loads((tmp_path / "test-results/source-refresh.json").read_text())
    expected = (
        datetime.fromisoformat(report["startedAt"]).astimezone(ZoneInfo("Pacific/Auckland")).date()
    )
    results = report["sources"]
    assert [s["status"] for s in results] == [
        "refreshed",
        "refreshed",
        "review-needed",
        "extract-failed",
    ]
    assert results[2]["missingPassages"] == [EXTRA]
    index = tmp_path / "src/guide/reference-index.json"
    assert index.stat().st_mode & 0o777 == 0o644
    records = json.loads(index.read_text())["records"]
    assert [r["checkedOn"] for r in records] == [expected.isoformat()] * 2 + ["2026-01-01"] * 2
    assert [r["coverage"] for r in records] == ["article", "excerpt", "excerpt", "excerpt"]
    assert records[0]["passages"] == [{"heading": "", "text": EXCERPT}, EXTRA]


def test_new_reviewed_passage_keeps_its_own_date_and_scope_changes_reset_coverage():
    ref = reference("article")
    prior = reconcile([ref], {}, {})
    prior["records"][0].update(checkedOn="2026-02-02", coverage="article")
    record = reconcile([ref], {"article": [EXTRA]}, prior)["records"][0]
    assert record["passages"][-1] == {**EXTRA, "checkedOn": ref["checkedOn"]}
    assert record["checkedOn"] == "2026-02-02"
    assert (
        reconcile([{**ref, "scope": "excerpt"}], {}, prior)["records"][0]["coverage"] == "excerpt"
    )


def test_failed_write_preserves_existing_snapshot(tmp_path):
    target = tmp_path / "index.json"
    target.write_text("{}")
    with pytest.raises(TypeError):
        write_json(target, {"invalid": object()})
    assert target.read_text() == "{}"
    assert list(tmp_path.iterdir()) == [target]


def test_failed_index_install_does_not_publish_refresh_report(tmp_path, monkeypatch):
    write_json(tmp_path / "sources/reviewed-passages.json", {})
    (tmp_path / "sources/references.json").write_text("[]")

    def fail_replace(path, target):
        raise OSError("index install failed")

    monkeypatch.setattr(type(tmp_path), "replace", fail_replace)
    with pytest.raises(OSError, match="index install failed"):
        build(tmp_path, refresh=True)
    assert not (tmp_path / "test-results/source-refresh.json").exists()
