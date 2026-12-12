"""Choose a style from the two scores for the same guide question."""

from decimal import Decimal
from typing import Literal, TypedDict


class Scores(TypedDict):
    grounded: float
    useful: float


def meets_threshold(scores: Scores | None) -> bool:
    return scores is not None and scores["grounded"] >= 0.85 and scores["useful"] >= 0.75


def review_decision(
    current: Scores | None, alternate: Scores | None
) -> Literal["promote", "keep", "needs-review"]:
    if alternate is not None and meets_threshold(alternate):
        if current is None:
            return "promote"
        # Decimal subtraction preserves an improvement of exactly 0.15.
        support = Decimal(str(alternate["grounded"])) - Decimal(str(current["grounded"]))
        usefulness = Decimal(str(alternate["useful"])) - Decimal(str(current["useful"]))
        if support >= 0 and usefulness >= 0 and support + usefulness >= Decimal("0.15"):
            return "promote"
    return "keep" if meets_threshold(current) else "needs-review"
