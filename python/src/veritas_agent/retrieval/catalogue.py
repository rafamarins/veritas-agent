"""Build a read-only search corpus from the shared, versioned guide files."""

import json
import os
from dataclasses import dataclass, replace
from functools import lru_cache
from pathlib import Path

from .publishers import publisher_documents
from .search import Document, SearchIndex
from .tokenizer import terms

GUIDE_URL = "https://rafael.co.nz/outros/home-veritas/"


def _read(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


@dataclass(frozen=True)
class Link:
    url: str
    topics: set[str]
    title: set[str]


def _guide_links(doc: Document, by_url: dict) -> list[Link]:
    result = []
    for url in doc.links:
        ref = by_url.get(url, {})
        title = set(terms(ref.get("title", ""))) - {"if", "you", "your"}
        shared = set(terms(ref.get("excerpt", ""))).intersection(terms(doc.title))
        result.append(Link(url, title | (shared - {"if", "you", "your"}), title))
    return result


def _guide_documents(answers: list[dict], cards: list[dict]) -> list[Document]:
    return [
        Document(
            a["id"],
            a["id"],
            "guide",
            "Home Veritas",
            a["question"],
            a["answer"],
            GUIDE_URL,
            links=(a["url"],),
            keywords=" ".join(t["question"] for t in a["translations"].values()),
        )
        for a in answers
    ] + [
        Document(
            c["id"],
            c["id"],
            "guide",
            "Home Veritas",
            c["question"],
            c["answer"],
            GUIDE_URL + "#/" + c["id"],
            keywords=c["topic"],
            links=tuple(c["links"]),
        )
        for c in cards
    ]


class Catalogue:
    def __init__(self, root: Path):
        answers = _read(root / "src/guide/answers.json")
        cards = _read(root / "src/guide/cards.json")
        references = _read(root / "sources/references.json")
        reviewed = _read(root / "sources/reviewed-passages.json")
        self.references = {r["id"]: r for r in references}
        languages = {
            "pt-BR": "Brazilian Portuguese",
            "es": "Spanish",
            "zh-Hans": "Simplified Chinese",
        }
        self.languages = {
            translation["question"].strip().lower(): languages[locale]
            for answer in answers
            for locale, translation in answer["translations"].items()
            if locale in languages
        }
        self.review_questions = {a["id"]: a["question"] for a in answers}
        guides = _guide_documents(answers, cards)
        by_url = {r["url"]: r for r in references}
        self.links = {g.id: _guide_links(g, by_url) for g in guides}
        official = publisher_documents(root, references, reviewed)
        self.guides = SearchIndex(guides)
        self.official = SearchIndex(official)
        self.inspection = next(g for g in guides if g.id == "inspect-1")
        self.inspection_evidence = []
        for source_id in ("ref-31", "ref-39"):
            for p in reviewed[source_id]:
                doc = next(d for d in official if d.source_id == source_id and p["text"] in d.text)
                self.inspection_evidence.append(replace(doc, text=p["text"], quote=p.get("quote")))
        self.inspection_terms = set(
            terms(
                " ".join(
                    [
                        self.inspection.title,
                        self.inspection.text,
                        *(d.text for d in self.inspection_evidence),
                    ]
                )
            )
        )
        self.auction_finance = [
            next(
                d
                for d in official
                if d.source_id == key and d.text == self.references[key]["excerpt"]
            )
            for key in ("ref-32", "ref-36")
        ]


@lru_cache(maxsize=1)
def load_catalogue() -> Catalogue:
    root = os.environ.get("VERITAS_DATA_ROOT")
    return Catalogue(Path(root) if root else Path(__file__).resolve().parents[4])
