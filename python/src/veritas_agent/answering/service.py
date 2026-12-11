"""Run one evidence-grounded turn through the OpenAI Agents SDK."""

import asyncio
from collections.abc import AsyncGenerator, Awaitable, Callable
from contextlib import aclosing

from agents import (
    Agent,
    AgentOutputSchema,
    Model,
    ModelSettings,
    RunConfig,
    Runner,
    RunResultStreaming,
)
from openai.types.responses import ResponseTextDeltaEvent
from pydantic import BaseModel, ConfigDict, Field

from ..retrieval.types import BuyerContext
from ..workers_ai import WorkersAIModel, daily_allocation_exceeded
from .evidence import Evidence
from .prompts import buyer_input, instructions
from .streaming import TextCallback, read_answer
from .validation import finish, insufficient


class DraftAnswer(BaseModel):
    model_config = ConfigDict(extra="forbid")
    answer: str
    sources: list[str] = Field(max_length=2)


def draft_schema(evidence: Evidence) -> AgentOutputSchema:
    schema = AgentOutputSchema(DraftAnswer)
    # Constrain generation to this request's evidence; select() checks it again on return.
    schema.json_schema()["properties"]["sources"]["items"]["enum"] = list(evidence.selectable)
    return schema


async def text_deltas(run: RunResultStreaming) -> AsyncGenerator[str, None]:
    events = run.stream_events()
    try:
        async for event in events:
            if event.type == "raw_response_event" and isinstance(
                event.data, ResponseTextDeltaEvent
            ):
                yield event.data.delta
    finally:
        if isinstance(events, AsyncGenerator):
            await events.aclose()


async def ask(
    context: BuyerContext,
    model: Model | None,
    style: str = "standard",
    *,
    on_text: TextCallback | None = None,
    on_model_call: Callable[[], Awaitable[None]] | None = None,
) -> dict:
    if not context["sources"]:
        return insufficient(no_passage=True)
    evidence = Evidence.from_context(context)
    fallback = {
        "mode": "sources",
        "answer": "I couldn’t verify an AI answer this time. Here are the closest passages I found.",
        "citations": evidence.fallback,
    }
    if model is None:
        return fallback

    output_type = str if on_text is not None else draft_schema(evidence)
    agent = Agent(
        name="Ask Veritas",
        model=model,
        instructions=instructions(
            context, list(evidence.selectable), style, streaming=on_text is not None
        ),
        model_settings=ModelSettings(
            store=False,
            max_tokens=650,
            temperature=0,
            extra_body=model.extra_body(output_type)
            if isinstance(model, WorkersAIModel)
            else {"reasoning_effort": "none"},
        ),
        output_type=output_type,
    )
    config = RunConfig(tracing_disabled=True, trace_include_sensitive_data=False)
    question = buyer_input(context, evidence.selectable, evidence.notes)
    if on_model_call is not None:
        await on_model_call()
    try:
        async with asyncio.timeout(120):
            if on_text is None:
                result = await Runner.run(agent, question, run_config=config, max_turns=1)
                draft: DraftAnswer = result.final_output
                return finish(draft.answer, evidence.select(draft.sources))

            run = Runner.run_streamed(agent, question, run_config=config, max_turns=1)
            try:
                async with aclosing(text_deltas(run)) as tokens:
                    return await read_answer(tokens, evidence, on_text)
            finally:
                if not run.is_complete:
                    run.cancel()
    except Exception as error:  # noqa: BLE001 -- provider adapters have distinct failure types.
        # CancelledError propagates. Do not log provider payloads or buyer text.
        if isinstance(model, WorkersAIModel) and daily_allocation_exceeded(error):
            return {**fallback, "providerQuotaExceeded": True}
        return fallback
