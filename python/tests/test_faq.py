"""Exercise the generated FAQ report against a disposable SQLite database."""

import json
import sqlite3
import sys
from uuid import uuid4

import pytest

from veritas_tools import ROOT, faq
from veritas_tools.guide import load_guide

GUIDE, PUBLISHED = load_guide(ROOT)
CANDIDATES = sorted(GUIDE.keys() - PUBLISHED.keys())


@pytest.fixture
def db():
    connection = sqlite3.connect(":memory:")
    connection.row_factory = sqlite3.Row
    connection.execute(
        "CREATE TABLE replies (id TEXT PRIMARY KEY, day TEXT, topic TEXT, mode TEXT, vote INTEGER)"
    )
    try:
        yield connection
    finally:
        connection.close()


def reply(db, topic, days_ago, mode="assistant", vote=0):
    receipt = str(uuid4())
    db.execute(
        "INSERT INTO replies VALUES (?, date('now', ?), ?, ?, ?)",
        (receipt, f"{-days_ago} days", topic, mode, vote),
    )
    return receipt


@pytest.fixture
def checkout(tmp_path):
    (tmp_path / "src").symlink_to(ROOT / "src", target_is_directory=True)
    (tmp_path / "test-results").mkdir()
    return tmp_path


def test_recurrence_rank_and_publisher_links(db, checkout):
    tie_a, tie_b, busy, recurring, spike = CANDIDATES[:5]
    for topic in [tie_b, tie_a, busy, recurring, *PUBLISHED, None, "retired-topic"]:
        for day in range(3):
            reply(db, topic, day)
    reply(db, recurring, 3, "cached", -1)
    reply(db, busy, 0, vote=-1)
    reply(db, busy, 0, "cached", 1)
    for _ in range(12):
        reply(db, spike, 0)
    db.execute("PRAGMA query_only = ON")
    sql = faq.report_sql(checkout, [])
    rows = db.execute(sql).fetchall()
    assert [(r["topic"], *r[3:]) for r in rows] == [
        (recurring, 4, 4, 1, 1),
        (busy, 5, 3, 1, 1),
        (tie_a, 3, 3, 0, 0),
        (tie_b, 3, 3, 0, 0),
    ]
    for row in rows:
        guide = GUIDE[row["topic"]]
        assert (row["question"], row["source_url"]) == (guide["question"], guide["url"])
    assert db.execute(sql).fetchall() == rows


def test_window_and_smoke_exclusions_precede_ranking(db, checkout):
    topic = CANDIDATES[0]
    reply(db, topic, 30, "cached", -1)
    reply(db, topic, 29)
    reply(db, topic, 1)
    smoke = reply(db, topic, 0, "cached", -1)
    reply(db, topic, -1, "cached", -1)
    db.execute("PRAGMA query_only = ON")
    rows = db.execute(faq.report_sql(checkout, [])).fetchall()
    assert [(r["topic"], *r[3:]) for r in rows] == [(topic, 3, 3, 1, 1)]
    path = checkout / "smoke.json"
    path.write_text(json.dumps([smoke.upper()]))
    assert not db.execute(faq.report_sql(checkout, [path])).fetchall()


def test_cli_excludes_auto_and_supplied_files_and_rejects_invalid_receipts(
    db, checkout, monkeypatch, capsys
):
    topic = CANDIDATES[0]
    for day in range(3):
        reply(db, topic, day)
    automatic = reply(db, topic, 0, "cached", -1)
    manual = reply(db, topic, 1, "cached", -1)
    path = checkout / "test-results/probe-live-verification.json"
    path.write_text(json.dumps([{"receipt": automatic}]))
    extra = checkout / "more.json"
    extra.write_text(json.dumps([manual, automatic]))
    monkeypatch.setattr(faq, "ROOT", checkout)
    monkeypatch.setattr(sys, "argv", ["faq", str(extra)])
    faq.main()
    sql = capsys.readouterr().out
    assert "2 known test receipts" in sql
    db.execute("PRAGMA query_only = ON")
    rows = db.execute(sql).fetchall()
    assert [(r["topic"], *r[3:]) for r in rows] == [(topic, 3, 3, 0, 0)]
    extra.write_text('[{"receipt":"missing-receipt"}]')
    with pytest.raises(SystemExit) as failed:
        faq.main()
    assert failed.value.code != 0
    output = capsys.readouterr()
    assert not output.out and "receipt" in output.err
