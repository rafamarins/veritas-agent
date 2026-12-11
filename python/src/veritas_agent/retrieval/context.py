"""Assemble the evidence envelope consumed by the answering agent."""

import re
from collections import Counter
from collections.abc import Mapping, Sequence

from .catalogue import Catalogue, load_catalogue
from .conversation import RECALL, FollowUp, follow_up, relevant_history
from .search import Document
from .tokenizer import terms
from .types import BuyerContext

_LOOKUPS = (
    (
        "ref-1",
        r"(?:auckland.*flood|flood.*(?:map|viewer|auckland))",
        "Look up mapped flood information in Auckland.",
    ),
    (
        "ref-3",
        r"(?:title|land) (?:search|register|records?)|(?:find|order|request).*record of title",
        "Search Land Information New Zealand for a record of title.",
    ),
    (
        "ref-5",
        r"(?:licen[cs]|register).*agent|agent.*(?:licen[cs]|register)",
        "Use the Real Estate Authority public register to check an agent.",
    ),
    (
        "ref-12",
        r"do i need (?:a )?(?:building )?consent|can i build|consent checker",
        "Open MBIE’s building consent tool to check a proposed project.",
    ),
)
_FINANCE = {
    "finance",
    "finances",
    "financing",
    "funding",
    "bank",
    "lender",
    "loan",
    "mortgage",
    "approval",
}


def _guides(corpus: Catalogue, query: tuple[str, ...], follow: FollowUp):
    ranked = sorted(
        corpus.guides.scores(query, follow.related), key=lambda row: row[0], reverse=True
    )
    top = []
    for score, doc in ranked:
        if score <= 0 or len(top) >= 4:
            break
        urls = doc.links
        if follow.new_terms is not None:
            urls = tuple(
                link.url
                for link in corpus.links[doc.id]
                if follow.new_terms.intersection(link.topics)
                or (link.title and link.title.issubset(query))
            )
        if urls:
            top.append((doc, urls))
    return top


def _references(corpus, query, follow, guides, linked):
    expanded = dict.fromkeys(follow.related)
    for doc, _ in guides[:2]:
        expanded.update(dict.fromkeys(terms(doc.title)))
    ranked = [
        (score + 3 * (doc.url in linked) + 5 * (doc.source_id in follow.previous_ids), doc)
        for score, doc in corpus.official.scores(query, expanded)
    ]
    ranked.sort(key=lambda row: row[0], reverse=True)
    picked: list[Document] = []
    counts: Counter = Counter()
    if (
        not follow.inspection
        and {"auction", "auctions"}.intersection(query)
        and _FINANCE.intersection(query)
    ):
        for doc in corpus.auction_finance:
            picked.append(doc)
            linked[doc.url] = None
            counts[doc.url] += 1

    reserved = {d.id for d in corpus.inspection_evidence}
    for score, doc in ranked:
        if score <= 0 or len(picked) >= (3 if follow.inspection else 7):
            break
        if follow.inspection and (doc.url not in linked or doc.id in reserved):
            continue
        if counts[doc.url] < 2 and doc not in picked:
            picked.append(doc)
            counts[doc.url] += 1
    if follow.inspection:
        picked.extend(corpus.inspection_evidence)
        linked.update(dict.fromkeys(d.url for d in corpus.inspection_evidence))
    return picked


def context_for(messages: Sequence[Mapping], question: str) -> BuyerContext:
    corpus = load_catalogue()
    query = terms(question)
    follow = follow_up(question, query, messages, corpus)
    top = _guides(corpus, query, follow)
    topic = next((doc for doc, _ in top if doc.id in corpus.review_questions), None)
    follow_guide = topic if follow.inspection else None
    linked = dict.fromkeys(url for _, urls in top[:3] for url in urls)
    picked = _references(corpus, query, follow, top, linked)
    guides = [doc for doc, _ in top[:3]]
    if follow.inspection and corpus.inspection not in guides:
        guides.append(corpus.inspection)
    picked.extend(guides)
    for key, pattern, description in _LOOKUPS:
        if re.search(pattern, question, re.IGNORECASE):
            ref = corpus.references[key]
            picked.insert(
                0,
                Document(
                    key, key, "lookup", ref["publisher"], ref["title"], description, ref["url"]
                ),
            )
    history = relevant_history(messages, query)
    if RECALL.search(question):
        picked.extend(
            Document(m["id"], m["id"], "memory", "You", "Earlier message", m["question"])
            for m in history
        )
    focus = set(query).union(follow.related)
    result: BuyerContext = {
        "question": question,
        "linkedUrls": list(linked),
        "previous": [{"question": m["question"], "answer": m["answer"]} for m in history],
        "sources": [d.source(i, focus, d is follow_guide) for i, d in enumerate(picked, 1)],
    }
    language = corpus.languages.get(question.strip().lower())
    if language:
        result["language"] = language
    if topic or follow.inspection:
        result["topic"] = topic.id if topic else corpus.inspection.id
    if follow_guide:
        result["followUpGuide"] = {"id": follow_guide.id, "referenceUrl": follow_guide.links[0]}
    return result
