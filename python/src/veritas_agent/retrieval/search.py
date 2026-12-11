"""Rank local documents and select traceable quotations."""

import math
import re
from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import dataclass

from .tokenizer import terms
from .types import Passage


@dataclass(frozen=True)
class Document:
    id: str
    source_id: str
    kind: str
    publisher: str
    title: str
    text: str
    url: str | None = None
    checked_on: str | None = None
    section: str | None = None
    quote: str | None = None
    keywords: str = ""
    links: tuple[str, ...] = ()

    def source(self, number: int, focus: set[str], opening: bool) -> Passage:
        quote, shortened = "", False
        if self.kind != "lookup":
            quote, shortened = (
                (self.quote, False) if self.quote else quotation(self.text, focus, opening)
            )
        passage: Passage = {
            "key": f"S{number}",
            "sourceId": self.source_id,
            "kind": self.kind,
            "publisher": self.publisher,
            "title": self.title,
            "text": self.text,
            "quote": quote,
            "shortened": shortened,
        }
        if self.url is not None:
            passage["url"] = self.url
        if self.checked_on is not None:
            passage["checkedOn"] = self.checked_on
        if self.section is not None:
            passage["section"] = self.section
        return passage


def quotation(text: str, focus: set[str], opening: bool) -> tuple[str, bool]:
    sentences = re.findall(r"[^.!?]+(?:[.!?]+(?=\s|$)|$)", text) or [text]
    if opening:
        passage = "".join(sentences[:2]).strip()
    else:
        candidates = [s.strip() for s in sentences if len(s.strip()) > 14]
        passage = max(candidates, key=lambda s: len(focus.intersection(terms(s))), default=text)
    quote = " ".join(passage.split()[:25])
    return quote, len(quote) < len(passage)


class SearchIndex:
    def __init__(self, documents: Sequence[Document]):
        self.rows: list[tuple[Document, dict[str, float]]] = []
        frequency: Counter[str] = Counter()
        for doc in documents:
            weights: dict[str, float] = {}
            for value, weight in ((doc.text, 1), (doc.keywords, 1.8), (doc.title, 3)):
                weights.update(dict.fromkeys(terms(value), weight))
            self.rows.append((doc, weights))
            frequency.update(weights.keys())
        self.rarity = {
            t: math.log(1 + (len(documents) - n + 0.5) / (n + 0.5)) for t, n in frequency.items()
        }

    def scores(self, query: Sequence[str], related: Iterable[str]):
        secondary = [t for t in related if t not in query]
        for doc, weights in self.rows:
            score = 0.0
            for term in query:
                score += weights.get(term, 0) * self.rarity.get(term, 0)
            for term in secondary:
                score += 0.47 * weights.get(term, 0) * self.rarity.get(term, 0)
            yield score, doc
