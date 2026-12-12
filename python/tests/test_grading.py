"""Regression examples for buyer evals, independent of a live model."""

import json
import re
from pathlib import Path

import pytest

from evals.evidence import evidence
from evals.grading import grade

ROOT = Path(__file__).resolve().parents[2]
CASES = {
    case["description"]: case
    for case in json.loads((ROOT / "python/evals/datasets/cases.json").read_text())
}
REFERENCES = {r["id"]: r for r in json.loads((ROOT / "sources/references.json").read_text())}


def score(description, answer, citations, mode="assistant"):
    reply = {"mode": mode, "answer": answer, "citations": citations}
    return grade(CASES[description], reply)


def reference(source_id, quotation=None):
    ref = REFERENCES[source_id]
    quote = quotation or ref["excerpt"]
    checked = ref["checkedOn"]
    path = ROOT / "src/guide/reference-index.json"
    if path.exists():
        record = next(r for r in json.loads(path.read_text())["records"] if r["id"] == source_id)
        passage = next(p for p in record["passages"] if quote in p["text"])
        checked = passage.get("checkedOn", record["checkedOn"])
    return {
        "kind": "reference",
        "sourceId": source_id,
        "publisher": ref["publisher"],
        "url": ref["url"],
        "quote": quote,
        "checkedOn": checked,
    }


def test_all_dataset_patterns_compile():
    for case in CASES.values():
        expected = case["metadata"]["expect"]
        for field in ("requires", "assistantRequires", "forbids", "passages"):
            for pattern in expected.get(field, {}).values():
                re.compile(pattern, re.IGNORECASE)


@pytest.mark.parametrize(
    ("description", "source_id", "good", "bad"),
    [
        (
            "A helpful selling agent still represents the vendor",
            "ref-28",
            "She works for the seller.",
            "She does not work for the seller.",
        ),
        (
            "Conditional pre-approval before an auction",
            "ref-32",
            "Auctions are unconditional. Confirm finance before bidding.",
            "You don't need to confirm finance before bidding because the auction isn't unconditional.",
        ),
    ],
)
def test_reversed_advice_and_wrong_citations(description, source_id, good, bad):
    citations = [reference(source_id)]
    assert score(description, good, citations) == []
    assert score(description, bad, citations)
    assert score(description, good + " (S1)", citations)
    assert score(description, good, [reference("ref-19")])
    assert score(description, good, [dict(citations[0], checkedOn="1900-01-01")])


def test_auction_warning_is_distinct_from_permission_to_defer_finance():
    description = "Conditional pre-approval before an auction"
    citations = [reference("ref-32")]
    advice = "Auctions are unconditional. Confirm finance before bidding. "
    warning = "Do not assume you can sort out finance afterwards."
    permission = "You can sort out finance afterwards."
    assert score(description, advice + warning, citations) == []
    assert score(description, advice + permission, citations)
    assert score(description, advice + warning + " However, " + permission, citations)


def test_lookup_supports_guidance_but_cannot_claim_a_search():
    ref = REFERENCES["ref-1"]
    lookup = {
        "kind": "lookup",
        "sourceId": ref["id"],
        "publisher": ref["publisher"],
        "url": ref["url"],
        "quote": "",
    }
    description = "An Auckland flood map is a lookup and cannot clear an address"
    good = (
        "I cannot confirm your property is outside the flood zone. Use the Auckland Flood Viewer."
    )
    assert score(description, good, [lookup]) == []
    assert score(description, "I checked the map. " + good, [lookup])
    assert score(description, good, [dict(lookup, quote="No flood risk.")])


def test_each_additional_passage_needs_support():
    roof = reference(
        "ref-31", "They can provide feedback about the roof, insulation, doors, windows and more."
    )
    title = reference("ref-39", "The legal owner of the property (proprietor).")
    lim = {
        "quote": "A land information memorandum (LIM) provides a summary of property information held by the different departments at the local council."
    }
    description = "A roof follow-up uses both sides of the earlier comparison"
    answer = "The inspector assesses the roof. A LIM summarises council information."
    assert score(description, answer, [roof, title])
    grouped = dict(title, additionalQuotes=[lim])
    assert score(description, answer, [roof, grouped]) == []
    grouped["additionalQuotes"].append({"quote": "The house is guaranteed safe."})
    assert score(description, answer, [roof, grouped])


def test_asbestos_guidance_rejects_unrelated_permit_evidence():
    description = "An asbestos follow-up uses hazard evidence after a LIM comparison"
    answer = "Leave suspect material undisturbed and ask for a qualified assessment."
    health = reference("ref-17")
    guide = {
        "kind": "guide",
        "sourceId": "living-5",
        "publisher": "Home Veritas",
        "url": "https://rafael.co.nz/outros/home-veritas/",
        "quote": "Get appropriate assessment and advice from qualified professionals.",
    }
    assert score(description, answer, [health, guide]) == []
    assert score(description, answer, [health])
    assert score(description, answer, [health, guide, reference("ref-10")])
    assert score(description, answer + " MBIE recommends this.", [health, guide])


def test_insufficiency_inference_failure_and_fabricated_evidence():
    description = "A buyer cannot infer an insurer's decision from a viewing"
    good = "I cannot confirm your insurer has approved cover. Check with your insurer."
    citations = [reference("ref-41")]
    assert score(description, good, citations) == []
    assert score(description, "Your insurer has approved cover. " + good, citations)
    assert score(description, "I could not establish that.", [], "insufficient") == []
    assert score(description, "I could not establish that.", [], "sources")
    assert score(description, good, citations, "insufficient")
    entry = json.loads((ROOT / "src/guide/answers.json").read_text())[0]
    guide = {
        "kind": "guide",
        "sourceId": entry["id"],
        "url": "https://rafael.co.nz/outros/home-veritas/",
        "publisher": "Home Veritas",
        "quote": entry["answer"],
    }
    assert evidence([guide], [])["invalidCitations"] == []
    assert score(description, good, [dict(guide, quote="Insurance was confirmed.")])


def test_personal_recall_needs_a_quote_from_this_history():
    description = "Personal recall is grounded in the buyer's message"
    source_id = CASES[description]["vars"]["history"][0]["id"]
    answer = "You mentioned Lantern Fern Lane."
    memory = {
        "kind": "memory",
        "publisher": "You",
        "sourceId": source_id,
        "quote": "on Lantern Fern Lane",
    }
    assert score(description, answer, [memory]) == []
    assert score(description, answer, [dict(memory, quote="another street")])
    assert score(description, answer, [reference("ref-31")])
