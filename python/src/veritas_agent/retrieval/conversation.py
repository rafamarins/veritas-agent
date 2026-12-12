"""Select relevant earlier turns and resolve comparison follow-ups."""

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from ..contracts import LIMITS
from .catalogue import Catalogue
from .tokenizer import terms

RECENT = re.compile(
    r"\b(it|that|those|this|same|they|then|instead|still|mentioned|did i|did we|isso|essa|esse|disso|ellos|esto|eso)\b|那|这个",
    re.IGNORECASE,
)
COMPARISON = re.compile(
    r"\b(?:you (?:just )?compared|(?:the|those|these) two (?:checks|reports|documents)|the (?:other|first|second) (?:check|one|report|document)|both of (?:them|those))\b",
    re.IGNORECASE,
)
INSPECTION = re.compile(
    r"\b(?:roof|inspection|inspector|lim|title|property file|ownership|plans)\b", re.IGNORECASE
)
COMPETING = re.compile(
    r"\b(?:mortgages?|lenders?|brokers?|fixed (?:or|and|versus|vs\.?|to) floating|interest rates?|insurance|insurers?|insurability|insurable|kiwisaver|deposits?|easements?|covenants?|flood(?:ing|s)?|natural hazards?)\b",
    re.IGNORECASE,
)
RECALL = re.compile(
    r"\b(did i (?:say|tell|mention)|did we (?:discuss|say)|i mentioned|remind me|qual (?:rua|endereco)|que te dije)\b",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class FollowUp:
    related: tuple[str, ...] = ()
    previous_ids: frozenset[str] = frozenset()
    new_terms: frozenset[str] | None = None

    @property
    def inspection(self) -> bool:
        return self.new_terms is not None


def follow_up(
    question: str, query: tuple[str, ...], messages: Sequence[Mapping], corpus: Catalogue
) -> FollowUp:
    if not messages:
        return FollowUp()
    last = messages[-1]
    ids = frozenset(c["sourceId"] for c in last.get("citations", []))
    from_inspection = last["question"] == corpus.inspection.title and corpus.inspection.id in ids
    comparison = COMPARISON.search(question)
    if (from_inspection and COMPETING.search(question)) or not (
        comparison or RECENT.search(question) or len(query) < 3
    ):
        return FollowUp()
    related = terms(last["question"])
    if from_inspection and (
        INSPECTION.search(question)
        or re.search(r"\byou (?:just )?compared\b", question, re.IGNORECASE)
        or (comparison and len(query) <= 3)
    ):
        clean = re.sub(
            r"\b(reports?|checks?|documents?|one) cover\b", r"\1", question, flags=re.IGNORECASE
        )
        return FollowUp(related, ids, frozenset(terms(clean)) - corpus.inspection_terms)
    return FollowUp(related, ids)


def relevant_history(messages: Sequence[Mapping], query: tuple[str, ...]) -> list[Mapping]:
    older = [
        (len(set(query).intersection(terms(m["question"]))), m)
        for m in messages[: -LIMITS.recent_turns]
    ]
    older.sort(key=lambda row: row[0], reverse=True)
    return [m for count, m in older[: LIMITS.history - LIMITS.recent_turns] if count] + list(
        messages[-LIMITS.recent_turns :]
    )
