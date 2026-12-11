"""Verify displayed citations against the public snapshot and supplied buyer history."""

import json
from functools import cache
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
GUIDE_URL = "https://rafael.co.nz/outros/home-veritas/"


def _read(path: str):
    return json.loads((ROOT / path).read_text(encoding="utf-8"))


@cache
def _sources():
    guides = {a["id"]: (GUIDE_URL, a["answer"]) for a in _read("src/guide/answers.json")}
    for card in _read("src/guide/cards.json"):
        guides[card["id"]] = (GUIDE_URL + "#/" + card["id"], card["answer"])
    references = {r["id"]: r for r in _read("sources/references.json")}
    snapshot = "src/guide/reference-index.json"
    if (ROOT / snapshot).exists():
        records = {r["id"]: r for r in _read(snapshot)["records"]}
    else:
        reviewed = _read("sources/reviewed-passages.json")
        records = {
            key: {**ref, "passages": [{"text": ref["excerpt"]}, *reviewed.get(key, [])]}
            for key, ref in references.items()
            if ref.get("excerpt")
        }
    return guides, references, records


def _verified(record: dict, citation: dict, quotes: list[str]) -> bool:
    return record.get("url") == citation.get("url") and all(
        any(
            passage.get("checkedOn", record["checkedOn"]) == citation.get("checkedOn")
            and quote in passage["text"]
            for passage in record.get("passages", [])
        )
        for quote in quotes
    )


def evidence(citations: list[dict], history: list[dict]) -> dict:
    guides, references, records = _sources()
    result = {
        "citationCount": len(citations),
        "publisherQuotes": {},
        "guideQuotes": {},
        "lookupSourceIds": [],
        "memorySourceIds": [],
        "invalidCitations": [],
    }
    for citation in citations:
        key = citation.get("sourceId")
        kind = citation.get("kind")
        publisher = citation.get("publisher")
        url = citation.get("url")
        reference = references.get(key)
        quotes = [
            citation.get("quote", ""),
            *(q.get("quote", "") for q in citation.get("additionalQuotes", [])),
        ]
        matches = reference and (url, publisher) == (reference["url"], reference["publisher"])
        if (
            kind == "lookup"
            and matches
            and reference.get("kind") == "lookup"
            and citation.get("quote") == ""
            and len(quotes) == 1
        ):
            result["lookupSourceIds"].append(key)
            continue
        if all(isinstance(q, str) and q.strip() for q in quotes):
            if (
                kind == "reference"
                and matches
                and reference.get("kind") != "lookup"
                and _verified(records.get(key, {}), citation, quotes)
            ):
                result["publisherQuotes"].setdefault(key, []).extend(quotes)
                continue
            if (
                kind == "memory"
                and publisher == "You"
                and any(
                    turn["id"] == key and all(q in turn["question"] for q in quotes)
                    for turn in history
                )
            ):
                result["memorySourceIds"].append(key)
                continue
            if kind == "guide" and publisher == "Home Veritas" and key in guides:
                guide_url, answer = guides[key]
                if url == guide_url and all(q in answer for q in quotes):
                    result["guideQuotes"].setdefault(key, []).extend(quotes)
                    continue
        result["invalidCitations"].append(key or kind or "unknown")
    return result


if __name__ == "__main__":
    import sys

    json.dump(evidence(json.load(sys.stdin), []), sys.stdout)
