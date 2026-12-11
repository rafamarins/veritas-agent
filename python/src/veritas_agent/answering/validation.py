"""Validate provider prose before it reaches the buyer or shared cache."""

import re

from .evidence import citations_for

MAX_ANSWER_LENGTH = 4200
SOURCE_KEY = re.compile(r"\bS[1-9]\d*\b", re.ASCII)
QUOTED_OR_KEY = re.compile(r'["“][^"”]*["”]|\bS[1-9]\d*\b', re.ASCII)
BUYER_QUESTION = re.compile(
    r'(\b(?:ask|take (?:this|the following)(?: specific)? question to)\b[^.:;!?"“”\n]*:\s*)'
    r'["“]([^.!?"“”\n]+\?)["”]',
    re.IGNORECASE,
)


def insufficient(*, no_passage: bool = False) -> dict:
    answer = (
        "I couldn’t find a matching passage. What would you like to know about buying a home in New Zealand?"
        if no_passage
        else "I couldn’t establish that from the guide or the indexed references. Which part would you like to check?"
    )
    return {"mode": "insufficient", "answer": answer, "citations": []}


def unquote_questions(text: str) -> str:
    return BUYER_QUESTION.sub(r"\1\2", text)


def display_prose(text: str, selected: list[dict]) -> str:
    if (
        not text.strip()
        or re.search("https?://", text, re.IGNORECASE)
        or len(text) > MAX_ANSWER_LENGTH
    ):
        raise ValueError("Invalid answer")
    for quote in re.findall(r'["“]([^"”]{12,})["”]', text):
        if not any(quote in s["text"] for s in selected):
            raise ValueError("Unsupported quotation")

    publishers = {s["key"]: s.get("publisher") for s in selected}

    def attribution(match: re.Match) -> str:
        publisher = publishers.get(match.group())
        if not publisher:
            raise ValueError("Unknown inline source")
        return publisher

    def substitute(match: re.Match) -> str:
        value = match.group()
        if value.startswith("S"):
            return attribution(match)
        if any(value[1:-1] in s["text"] for s in selected):
            return value
        return SOURCE_KEY.sub(attribution, value)

    result = QUOTED_OR_KEY.sub(substitute, text)
    if len(result) > MAX_ANSWER_LENGTH:
        raise ValueError("Answer too long")
    return result


def finish(text: str, selected: list[dict]) -> dict:
    if not selected:
        return insufficient()
    answer = display_prose(unquote_questions(text), selected).strip()
    return {"mode": "assistant", "answer": answer, "citations": citations_for(selected)}
