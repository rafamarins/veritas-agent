"""Compile the agent rules the Worker needs before contacting Python."""

from .cache import english_variants
from .review import MAX_TOPICS, RANK_TOPICS, SEEDS
from .scope import RULES


def build_policy(guide_ids: set[str]) -> dict:
    variants = english_variants()
    unknown = (variants.keys() | set(SEEDS)) - guide_ids
    if unknown:
        raise ValueError(f"Unknown public guide topics: {sorted(unknown)}")
    return {
        "cache": variants,
        "scope": RULES,
        "review": {"seeds": SEEDS, "limit": MAX_TOPICS, "rankTopics": RANK_TOPICS},
    }
