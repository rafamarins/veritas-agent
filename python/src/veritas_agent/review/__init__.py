"""Replay a public guide question in both supported styles."""

from agents import Model
from openai import DefaultAsyncHttpxClient

from ..answering import ask
from ..contracts import ReviewRequest, Style
from ..retrieval import context_for
from ..retrieval.catalogue import load_catalogue
from ..retrieval.types import BuyerContext
from .decision import review_decision
from .jev import JUDGE_MODEL, judge_answer


async def evaluate(
    context: BuyerContext, model: Model | None, style: Style, client: DefaultAsyncHttpxClient
) -> dict:
    reply = await ask(context, model, style)
    return {
        "style": style,
        "judgeModel": JUDGE_MODEL,
        "mode": reply["mode"],
        "answer": reply["answer"],
        "sourceIds": [citation["sourceId"] for citation in reply["citations"]],
        "scores": await judge_answer(client, context, reply),
    }


async def review_topic(query: ReviewRequest, model: Model | None, api_key: str) -> dict:
    context = context_for([], load_catalogue().review_questions[query.topic])
    alternate_style = "source-first" if query.style == "standard" else "standard"
    async with DefaultAsyncHttpxClient(
        headers={"authorization": f"Bearer {api_key}"},
        follow_redirects=False,
        trust_env=False,
        timeout=45,
    ) as client:
        current = await evaluate(context, model, query.style, client)
        alternate = await evaluate(context, model, alternate_style, client)
    return {
        "topic": query.topic,
        "current": current,
        "alternate": alternate,
        "decision": review_decision(current["scores"], alternate["scores"]),
    }
