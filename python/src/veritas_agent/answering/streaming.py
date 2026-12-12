"""Decode the source header and release only checked prefixes of an answer."""

import json
import re
from collections.abc import AsyncIterable, Awaitable, Callable

from ..contracts import LIMITS
from .evidence import Evidence
from .validation import MAX_ANSWER_LENGTH, display_prose, finish, insufficient, unquote_questions

TextCallback = Callable[[str], Awaitable[None]]


def unfinished_quote(text: str) -> int | None:
    start = None
    for match in re.finditer('["“”]', text):
        if start is None and match.group() != "”":
            start = match.start()
        elif match.group() != "“":
            start = None
    return start


async def read_answer(
    tokens: AsyncIterable[str], evidence: Evidence, on_text: TextCallback
) -> dict:
    selected = None
    text = ""
    sent = 0
    async for token in tokens:
        text += token
        if selected is None:
            text = text.lstrip()
            header, newline, rest = text.partition("\n")
            if len(header) > 96:
                raise ValueError("Invalid source list")
            if not newline:
                continue
            selected = evidence.select(json.loads(header))
            if len({s["sourceId"] for s in selected}) > LIMITS.citations:
                raise ValueError("Too many sources")
            if not selected:
                return insufficient()
            text = rest

        text = text.lstrip()
        if len(text) > MAX_ANSWER_LENGTH:
            raise ValueError("Answer too long")
        # A chunk boundary may fall inside a URL, source key or direct quote.
        complete_words = re.sub(
            r"[a-z0-9:/]+$", "", unquote_questions(text), flags=re.IGNORECASE | re.ASCII
        )
        prefix = complete_words[: unfinished_quote(complete_words)]
        if prefix.strip():
            checked = display_prose(prefix, selected)
            if len(checked) > sent:
                await on_text(checked[sent:])
                sent = len(checked)

    if selected is None and text.strip() == "[]":
        return insufficient()
    if selected is None or unfinished_quote(text) is not None:
        raise ValueError("Incomplete answer")
    reply = finish(text, selected)
    if len(reply["answer"]) > sent:
        await on_text(reply["answer"][sent:])
    return reply
