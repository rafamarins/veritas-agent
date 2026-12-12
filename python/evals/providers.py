"""Exercise the public chat stream or the agent directly with fictional buyer turns."""

import asyncio
import json
import os
from collections.abc import Callable
from contextlib import aclosing
from urllib.parse import urlsplit

import httpx2
from agents import Model

from veritas_agent.contracts import LIMITS, AskRequest, ChatRequest, utf16_length
from veritas_agent.events import answer_events


def preview_endpoint() -> str:
    base = os.environ.get("VERITAS_BASE_URL") or "http://127.0.0.1:8794/"
    url = urlsplit(base)
    if (
        url.scheme not in {"http", "https"}
        or url.hostname not in {"127.0.0.1", "localhost", "::1"}
        or url.username is not None
        or url.password is not None
        or "\\" in url.netloc
    ):
        raise ValueError("VERITAS_BASE_URL must point to a local preview.")
    path = url.path.rstrip("/") + "/api/chat"
    return url._replace(path=path, query="", fragment="").geturl()


async def ask_preview(client: httpx2.AsyncClient, question: str, history: list[dict]) -> dict:
    async with (
        asyncio.timeout(145),
        client.stream(
            "POST",
            preview_endpoint(),
            headers={"accept": "application/x-ndjson"},
            json=ChatRequest.model_validate(
                {"question": question, "history": history, "cache": "bypass"}
            ).model_dump(),
            follow_redirects=False,
            timeout=145,
        ) as response,
    ):
        response.raise_for_status()
        async for line in response.aiter_lines():
            if not line.strip():
                continue
            if utf16_length(line) > LIMITS.stream_record:
                raise ValueError("Oversized chat record")
            event = json.loads(line)
            if not isinstance(event, dict):
                raise TypeError("Invalid chat event")
            if event.get("type") == "delta" and isinstance(event.get("text"), str):
                continue
            reply = event.get("reply", {})
            if (
                event.get("type") == "done"
                and isinstance(reply, dict)
                and isinstance(reply.get("answer"), str)
                and reply["answer"].strip()
                and reply.get("receipt")
                and isinstance(reply.get("citations"), list)
            ):
                return reply
            raise ValueError("Invalid chat event")
    raise ValueError("Incomplete chat response")


async def ask_agent(
    model: Model,
    question: str,
    history: list[dict],
    on_text: Callable[[str], None] | None = None,
) -> dict:
    turns = [
        {
            "id": turn["id"],
            "answer": turn["answer"],
            "question": turn["question"],
            "citations": [{"sourceId": key} for key in turn["sourceIds"]],
        }
        for turn in history
    ]
    request = AskRequest.model_validate({"question": question, "history": turns, "stream": True})
    async with aclosing(answer_events(request, model)) as events:
        async for line in events:
            event = json.loads(line)
            if event["type"] == "delta" and on_text:
                on_text(event["text"])
            elif event["type"] == "done":
                return event["reply"]
            elif event["type"] == "error":
                raise ValueError("Agent generation failed")
    raise ValueError("Incomplete agent response")
