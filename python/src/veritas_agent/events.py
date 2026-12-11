"""Stream validated text and model-call accounting back to the edge Worker."""

import asyncio
import json
from collections.abc import AsyncGenerator
from contextlib import suppress

from agents import Model

from .answering import ask
from .contracts import AskRequest
from .retrieval import context_for


async def answer_events(
    request: AskRequest, model: Model | None, revision: str | None = None
) -> AsyncGenerator[bytes, None]:
    history = [turn.model_dump(mode="json") for turn in request.history]
    context = context_for(history, request.question)
    topic = context.get("topic")
    style = request.policies.get(topic, request.style) if topic else request.style
    queue: asyncio.Queue[dict] = asyncio.Queue(maxsize=1)

    async def on_text(text: str) -> None:
        await queue.put({"type": "delta", "text": text})

    async def on_model_call() -> None:
        await queue.put({"type": "model_call"})

    async def generate() -> None:
        try:
            async with asyncio.timeout(125):
                reply = await ask(
                    context,
                    model,
                    style,
                    on_text=on_text if request.stream else None,
                    on_model_call=on_model_call,
                )
            event = {"type": "done", "topic": topic, "reply": reply}
            if revision:
                event["revision"] = revision
            if reply.pop("providerQuotaExceeded", False):
                event["providerQuotaExceeded"] = True
            if request.include_evidence:
                event["sources"] = [
                    {"sourceId": source["sourceId"], "text": source["text"]}
                    for source in context["sources"]
                ]
            await queue.put(event)
        except Exception:  # noqa: BLE001 -- end the stream without exposing provider errors.
            # Buyer text and provider error bodies must never reach the Worker logs.
            await queue.put({"type": "error"})

    task = asyncio.create_task(generate())
    try:
        while True:
            event = await queue.get()
            yield (json.dumps(event, ensure_ascii=False) + "\n").encode()
            if event["type"] in {"done", "error"}:
                break
    finally:
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task
