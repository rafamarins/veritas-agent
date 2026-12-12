"""Enumerate complete public questions so extra buyer details always bypass the cache."""

from itertools import product

BUYER = ("i", "a buyer")
WHEN = ("at", "during")
DIFFERENCE = ("what is the difference between", "what's the difference between")


def phrases(*parts: str | tuple[str, ...]) -> list[str]:
    choices = [(part,) if isinstance(part, str) else part for part in parts]
    return [" ".join(filter(None, words)) for words in product(*choices)]


def english_variants() -> dict[str, list[str]]:
    mortgage = phrases(DIFFERENCE, ("principal and interest", "interest and principal"))
    mortgage.append("what do principal and interest mean")
    agent = phrases(("the", "a"), ("selling", "listing"), "agent")
    return {
        "deposit-3": phrases(
            "do i pay",
            ("the", "a"),
            ("sale", "sales", "contract"),
            "deposit",
            ("on top of", "in addition to"),
            ("my", "the"),
            ("bank", "mortgage"),
            "deposit",
        ),
        "search-9": phrases(
            "what should",
            BUYER,
            ("look for", "look out for", "check", "notice", "pay attention to"),
            WHEN,
            ("an open home", "an open house", "a home viewing", "a property viewing"),
        ),
        "inspect-1": [
            *phrases(
                DIFFERENCE, ("a lim and a building inspection", "a building inspection and a lim")
            ),
            "can a lim replace a building inspection",
        ],
        "offer-7": phrases(
            ("which items", "which chattels"),
            ("are normally included in", "usually come with"),
            ("a house sale", "a property sale"),
        ),
        "mortgage-1": phrases(
            tuple(mortgage),
            ("", "on a mortgage", "on a home loan", "for a mortgage", "for a home loan"),
        ),
        "settlement-1": [
            *phrases(
                "what",
                ("", "usually", "normally"),
                "happens on",
                ("settlement day", "the day of settlement"),
            ),
            *phrases(
                ("what is", "what's", "can you explain", "explain"), "the settlement day process"
            ),
        ],
        "settlement-2": phrases(
            "what should",
            BUYER,
            ("check", "look for"),
            WHEN,
            ("a", "the"),
            ("pre-settlement", "pre settlement"),
            ("inspection", "walk-through", "walk through"),
        ),
        "agents-1": [
            *phrases("who does", tuple(agent), ("represent", "work for")),
            *phrases("who is", tuple(agent), "working for"),
        ],
    }
