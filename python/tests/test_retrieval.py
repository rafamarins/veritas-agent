import json
from pathlib import Path

import pytest

from veritas_agent.answering.evidence import Evidence
from veritas_agent.answering.prompts import instructions
from veritas_agent.retrieval import context_for
from veritas_agent.retrieval.publishers import publisher_documents

ROOT = Path(__file__).resolve().parents[2]
ANSWERS = json.loads((ROOT / "src/guide/answers.json").read_text())
PILL = next(a for a in ANSWERS if a["id"] == "inspect-1")


def test_translations_retrieve_guide_and_keep_answer_language():
    for code, language in (
        ("es", "Spanish"),
        ("pt-BR", "Brazilian Portuguese"),
        ("zh-Hans", "Simplified Chinese"),
    ):
        question = PILL["translations"][code]["question"]
        context = context_for([], question)
        assert context["language"] == language
        assert PILL["id"] in {s["sourceId"] for s in context["sources"]}
        assert all(s["quote"] in s["text"] for s in context["sources"])


def test_comparison_follow_up_recovers_publisher_and_new_topic():
    history = [{**PILL, "citations": [{"sourceId": PILL["id"]}]}]
    original = context_for(history, "What do the two reports cover?")
    assert {s["sourceId"] for s in original["sources"] if s["kind"] == "reference"} == {
        "ref-31",
        "ref-39",
    }
    hazard = context_for(
        history, "Could that roof contain asbestos, and what should I do before disturbing it?"
    )
    assert hazard["sources"][0]["sourceId"] == "ref-17"
    assert hazard["topic"] == hazard["followUpGuide"]["id"] == "living-5"
    ids = {s["sourceId"] for s in hazard["sources"]}
    assert {"ref-39", "ref-31", "inspect-1"}.issubset(ids)
    assert "ref-10" not in ids


def test_auction_timing_and_finance_are_both_selectable():
    context = context_for([], "Can the lender confirm our loan after the auction?")
    assert [s["sourceId"] for s in context["sources"][:2]] == ["ref-32", "ref-36"]
    assert all(s["url"] in context["linkedUrls"] for s in context["sources"][:2])


def test_lookup_link_and_private_recall_have_distinct_provenance():
    lookup = context_for([], "Where can I find the Auckland flood map?")["sources"][0]
    assert lookup["kind"] == "lookup" and lookup["quote"] == ""
    history = [
        {"id": "first", "question": "I saw a red garage.", "answer": "Thanks.", "citations": []}
    ]
    recall = context_for(history, "Did I mention a garage?")
    memory = next(s for s in recall["sources"] if s["kind"] == "memory")
    assert memory["sourceId"] == "first"
    assert memory["text"] == history[0]["question"]
    assert "url" not in memory
    assert recall["previous"] == [{"question": "I saw a red garage.", "answer": "Thanks."}]


def test_expanded_index_keeps_dates_and_rejects_old_urls(tmp_path):
    directory = tmp_path / "src/guide"
    directory.mkdir(parents=True)
    path = directory / "reference-index.json"
    ref = {
        "id": "sample",
        "excerpt": "Seed.",
        "title": "Publisher page",
        "publisher": "Publisher",
        "url": "https://example.com/current",
        "checkedOn": "2025-01-01",
    }
    reviewed = {"sample": [{"heading": "Scope", "text": "Reviewed detail."}]}
    record = {
        "id": "sample",
        "url": ref["url"],
        "checkedOn": "2025-02-02",
        "passages": [
            {"heading": "", "text": "Seed."},
            {"heading": "Details", "text": "Extra text."},
        ],
    }
    path.write_text(json.dumps({"records": [record]}))
    docs = publisher_documents(tmp_path, [ref], reviewed)
    assert [(d.text, d.checked_on) for d in docs] == [
        ("Seed.", "2025-02-02"),
        ("Extra text.", "2025-02-02"),
        ("Reviewed detail.", "2025-01-01"),
    ]
    record["url"] = "https://example.com/old"
    path.write_text(json.dumps({"records": [record]}))
    assert [d.text for d in publisher_documents(tmp_path, [ref], reviewed)] == [
        "Seed.",
        "Reviewed detail.",
    ]


@pytest.mark.parametrize(
    ("question", "expected"),
    [
        (
            "No match for a flood plain, flood prone area or overland flow path. Drainage?",
            {"ref-49", "ref-52"},
        ),
        (
            "Stormwater unknown. What about drains and consents for an extension?",
            {"ref-52", "ref-10"},
        ),
        ("Moderate or higher shallow landslide susceptibility. Which slope reports?", {"ref-50"}),
        (
            "Base zone identified at the address point. What about development next door?",
            {"ref-51", "ref-53"},
        ),
        ("What if the LIM and property file are missing consent records?", {"ref-39", "ref-9"}),
    ],
)
def test_auckland_checks_keep_publisher_evidence_for_follow_ups(question, expected):
    original = "My Auckland map check. " + question
    history = [{"question": original, "answer": "Check with the council.", "citations": []}]
    for context in (context_for([], original), context_for(history, "Who can check that for me?")):
        evidence = Evidence.from_context(context)
        sources = {
            s["sourceId"]
            for s in evidence.selectable.values()
            if s["kind"] == "reference" and s["checkedOn"] and s["quote"] in s["text"]
        }
        assert expected <= sources
        prompt = instructions(context, list(evidence.selectable), "standard", streaming=True)
        assert "never establishes safety" in prompt
        assert "Do not assume which" in prompt
        assert "lower category may still be mapped" in prompt
        assert "a neighbour's zone" in prompt
    assert not context_for([], "Who can check that for me?").get("propertyChecks")


@pytest.mark.parametrize(
    ("city", "question", "expected"),
    [
        ("Auckland", "What should I ask them?", True),
        ("Wellington", "What should I ask them?", False),
        ("Auckland", "What about mortgages?", False),
    ],
)
def test_drainage_follow_up_keeps_only_auckland_property_context(city, question, expected):
    original = (
        f"My {city} map check couldn’t confirm a stormwater feature. Before planning "
        "an extension, what should I ask the council about drains and consents?"
    )
    history = [
        {"question": q, "answer": "Ask the council.", "citations": [{"sourceId": "ref-52"}]}
        for q in (original, "Who can check that for me?")
    ]
    context = context_for(history, question)
    assert context.get("propertyChecks", False) is expected
    if expected:
        evidence = Evidence.from_context(context)
        assert any(s["sourceId"] == "ref-52" for s in evidence.selectable.values())
        prompt = instructions(context, list(evidence.selectable), "standard", streaming=True)
        assert "never establishes safety" in prompt
