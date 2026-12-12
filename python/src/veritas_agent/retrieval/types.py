"""Evidence passed from deterministic retrieval to a single agent turn."""

from typing import NotRequired, TypedDict


class Passage(TypedDict):
    key: str
    sourceId: str
    kind: str
    publisher: str
    title: str
    text: str
    quote: str
    shortened: bool
    url: NotRequired[str]
    section: NotRequired[str]
    checkedOn: NotRequired[str]


class RelatedGuide(TypedDict):
    id: str
    referenceUrl: str


class BuyerContext(TypedDict):
    question: str
    linkedUrls: list[str]
    previous: list[dict[str, str]]
    sources: list[Passage]
    topic: NotRequired[str]
    propertyChecks: NotRequired[bool]
    language: NotRequired[str]
    followUpGuide: NotRequired[RelatedGuide]
