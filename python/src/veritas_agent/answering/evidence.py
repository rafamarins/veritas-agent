"""Select citable evidence and attach publisher metadata from the index."""

from collections.abc import Mapping
from dataclasses import dataclass

from ..contracts import LIMITS
from ..retrieval.types import BuyerContext


def citation(source: Mapping[str, object]) -> dict:
    fields = (
        "sourceId",
        "kind",
        "publisher",
        "title",
        "url",
        "section",
        "checkedOn",
        "quote",
        "shortened",
    )
    return {field: source[field] for field in fields if field in source}


@dataclass
class Evidence:
    selectable: dict[str, dict]
    notes: list[str]
    fallback: list[dict]

    @classmethod
    def from_context(cls, context: BuyerContext) -> "Evidence":
        sources = context["sources"]
        follow_up = context.get("followUpGuide") or {}
        guide = next(
            (s for s in sources if s["kind"] == "guide" and s["sourceId"] == follow_up.get("id")),
            None,
        )
        publisher = next(
            (
                s
                for s in sources
                if guide
                and s["kind"] == "reference"
                and s.get("url") == follow_up.get("referenceUrl")
            ),
            None,
        )
        urls = context.get("linkedUrls", ())
        linked = any(s["kind"] == "reference" and s.get("url") in urls for s in sources)
        notes = (
            [s["text"] for s in sources if s["kind"] == "guide"] if linked and not publisher else []
        )
        selectable = {}
        for source in sources:
            if linked and not (
                source is guide
                or source["kind"] in {"lookup", "memory"}
                or (source["kind"] == "reference" and source.get("url") in urls)
            ):
                continue
            companion = None
            if source is guide:
                companion = publisher
            elif source["kind"] == "reference" and source.get("url") == follow_up.get(
                "referenceUrl"
            ):
                companion = guide
            key = f"S{len(selectable) + 1}"
            selectable[key] = {**source, "key": key, "companion": companion}
        fallback = []
        ids = set()
        for source in sources:
            if source["sourceId"] not in ids:
                ids.add(source["sourceId"])
                fallback.append(citation(source))
            if len(fallback) == 2:
                break
        if guide and publisher and publisher["sourceId"] in ids and guide["sourceId"] not in ids:
            fallback.append(citation(guide))
        return cls(selectable, notes, fallback)

    def select(self, keys: list[str]) -> list[dict]:
        if not isinstance(keys, list):
            raise TypeError("Missing sources")
        # Local models sometimes encode an abstention as a single empty string.
        # Discard the draft in this case; a substantive unknown key is still an error.
        if keys == [""]:
            return []
        selected = []
        for key in keys:
            source = self.selectable.get(key)
            if not source or source["quote"] not in source["text"]:
                raise ValueError("Unknown evidence")
            selected.append(source)
        return selected


def citations_for(selected: list[dict]) -> list[dict]:
    ids = {s["sourceId"] for s in selected}
    companions = [
        s["companion"]
        for s in selected
        if s.get("companion") and s["companion"]["sourceId"] not in ids
    ]
    citations = {}
    for source in [*selected, *companions]:
        key = (source["sourceId"], source.get("checkedOn"))
        if key not in citations:
            if len(citations) < LIMITS.citations:
                citations[key] = citation(source)
            continue
        existing = citations[key]
        quote = source["quote"]
        if (
            quote
            and quote != existing["quote"]
            and all(q["quote"] != quote for q in existing.get("additionalQuotes", []))
        ):
            existing.setdefault("additionalQuotes", []).append(
                {k: source[k] for k in ("quote", "shortened", "section") if k in source}
            )
    return list(citations.values())
