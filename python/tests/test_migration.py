"""Buyer behaviours carried forward when the original Worker agent was removed."""

import asyncio
import json
from pathlib import Path

import pytest

from veritas_agent.answering import ask
from veritas_agent.answering.evidence import Evidence
from veritas_agent.answering.streaming import read_answer
from veritas_agent.answering.validation import finish
from veritas_agent.retrieval import context_for

ROOT = Path(__file__).resolve().parents[2]
ANSWERS = json.loads((ROOT / "src/guide/answers.json").read_text())
PILL = next(entry for entry in ANSWERS if entry["id"] == "inspect-1")
HISTORY = [{**PILL, "citations": [{"sourceId": PILL["id"]}]}]


def read_stream(chunks, evidence, visible):
    async def tokens():
        for chunk in chunks:
            yield chunk

    async def on_text(part):
        visible.append(part)

    return asyncio.run(read_answer(tokens(), evidence, on_text))


def test_all_guide_links_resolve_to_the_catalogue():
    refs = json.loads((ROOT / "sources/references.json").read_text())
    cards = json.loads((ROOT / "src/guide/cards.json").read_text())
    urls = {ref["url"] for ref in refs}
    assert all(ref["url"].startswith("https://") for ref in refs)
    assert all(entry["url"] in urls for entry in ANSWERS)
    assert all(link in urls for card in cards for link in card["links"])
    assert all(
        entry["translations"][lang]["question"].strip()
        for entry in ANSWERS
        for lang in ("pt-BR", "es", "zh-Hans")
    )


@pytest.mark.parametrize(
    ("question", "title_fragment", "guide_fragment"),
    [
        (
            "After that, how do I compare the two reports from my mortgage broker about fixed and floating rates?",
            "types of mortgages",
            "floating rates",
        ),
        (
            "After that, how do I compare the two reports from my real estate agent about sale agreements?",
            "agent",
            "written agreement",
        ),
    ],
)
def test_follow_up_can_switch_away_from_the_inspection(question, title_fragment, guide_fragment):
    ctx = context_for(HISTORY, question)
    assert ctx["previous"][0]["question"] == PILL["question"]
    assert any(
        source["kind"] == "reference"
        and source["url"] in ctx["linkedUrls"]
        and title_fragment in source["title"].lower()
        for source in ctx["sources"]
    )
    assert any(
        source["kind"] == "guide" and guide_fragment in source["text"].lower()
        for source in ctx["sources"]
    )


def test_recall_keeps_the_relevant_older_buyer_message():
    history = [
        {"id": str(i), "question": text, "answer": "Acknowledged.", "citations": []}
        for i, text in enumerate(
            ["I saw a rimu staircase.", "I saw a window."] + ["Is it sunny?"] * 6
        )
    ]
    ctx = context_for(history, "Did I mention a rimu staircase?")
    memories = [s for s in ctx["sources"] if s["kind"] == "memory"]
    assert [s["sourceId"] for s in memories] == ["0", "2", "3", "4", "5", "6", "7"]
    assert memories[0]["quote"] == history[0]["question"]
    assert memories[0]["publisher"] == "You"


def test_unavailable_model_preserves_ranked_consent_evidence():
    ctx = context_for(HISTORY, "Could asbestos in that roof affect building consent requirements?")
    ranked = list(dict.fromkeys(s["sourceId"] for s in ctx["sources"]))[:2]
    assert "ref-10" in ranked
    reply = asyncio.run(ask(ctx, None))
    assert reply["mode"] == "sources"
    assert [c["sourceId"] for c in reply["citations"][:2]] == ranked


def test_display_groups_verified_sections_and_deduplicates_quotes():
    ctx = context_for(
        HISTORY, "Which of those records identifies the owner and where are the original plans?"
    )
    evidence = Evidence.from_context(ctx)
    title = next(s for s in evidence.selectable.values() if "legal owner" in s["quote"].lower())
    plans = next(s for s in evidence.selectable.values() if "original plans" in s["quote"].lower())
    selected = evidence.select([title["key"], plans["key"], plans["key"]])
    reply = finish("Check the title for ownership and the property file for the plans.", selected)
    (citation,) = reply["citations"]
    assert citation["quote"] == title["quote"]
    assert citation["checkedOn"] == title["checkedOn"] == plans["checkedOn"]
    assert citation["additionalQuotes"] == [
        {key: plans[key] for key in ("quote", "shortened", "section")}
    ]


def test_chinese_stream_releases_complete_fragments_without_spaces():
    ctx = context_for([], PILL["translations"]["zh-Hans"]["question"])
    evidence = Evidence.from_context(ctx)
    visible = []
    chunks = ['["S1"]\n可以向市议会', "索取相关记录。"]
    reply = read_stream(chunks, evidence, visible)
    assert visible == ["可以向市议会", "索取相关记录。"]
    assert reply["answer"] == "".join(visible)
    assert reply["citations"]


def test_suggested_buyer_question_and_attributed_claim_are_distinct():
    evidence = Evidence.from_context(context_for([], "What does a LIM tell me?"))
    question = "Are there any council plans showing the bedroom?"
    visible = []
    reply = read_stream(['["S1"]\nAsk the council: “', question, "”"], evidence, visible)
    assert reply["answer"] == "".join(visible) == "Ask the council: " + question

    visible = []
    with pytest.raises(ValueError, match="Unsupported quotation"):
        read_stream(['["S1"]\nAccording to the council: “', question, "”"], evidence, visible)
    assert question not in "".join(visible)


def test_bad_source_headers_are_rejected_before_any_prose_is_shown():
    keys = [f"S{n}" for n in range(1, 5)]
    evidence = Evidence(
        selectable={
            k: {"sourceId": k, "text": "Publisher passage.", "quote": "Publisher passage."}
            for k in keys
        },
        notes=[],
        fallback=[],
    )
    for header in ("[" + " " * 96 + "]", json.dumps(keys)):
        visible = []
        with pytest.raises(ValueError):
            read_stream([header, "\nA draft answer."], evidence, visible)
        assert not visible
