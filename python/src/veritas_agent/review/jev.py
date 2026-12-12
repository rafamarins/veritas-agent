"""Verify every displayed quote before sending a public guide replay to Jev."""

import asyncio
import json

from openai import DefaultAsyncHttpxClient
from pydantic import BaseModel, Field

from ..retrieval.types import BuyerContext
from .decision import Scores

JUDGE_MODEL = "jev-1.14.0"
QUESTIONS = {
    "grounded": {
        "type": "noul",
        "instructions": (
            "Does the answer limit factual claims to the supplied evidence, with no "
            "unsupported legal, financial or property-specific conclusion?"
        ),
    },
    "useful": {
        "type": "noul",
        "instructions": (
            "Does the answer address this buyer question and give a useful next step "
            "supported by the passages?"
        ),
    },
}


class Rating(BaseModel):
    noul: float = Field(strict=True, ge=0, le=1, allow_inf_nan=False)


class Answers(BaseModel):
    grounded: Rating
    useful: Rating


def cited_passages(context: BuyerContext, reply: dict) -> list[str]:
    if reply["mode"] != "assistant" or context["previous"]:
        return []
    passages = []
    for citation in reply["citations"]:
        for item in [citation, *citation.get("additionalQuotes", [])]:
            quote = item.get("quote")
            if not quote or not quote.strip():
                return []
            for source in context["sources"]:
                if source["sourceId"] == citation["sourceId"] and quote in source["text"]:
                    passages.append(source["text"])
                    break
            else:
                return []
    return passages


async def judge_answer(
    client: DefaultAsyncHttpxClient, context: BuyerContext, reply: dict
) -> Scores | None:
    evidence = cited_passages(context, reply)
    if not evidence:
        return None
    state = {"question": context["question"], "answer": reply["answer"], "evidence": evidence}
    async with asyncio.timeout(45):
        response = await client.post(
            "https://api.typesafe.ai/v1/systemone",
            json={"model": JUDGE_MODEL, "questions": QUESTIONS, "state": json.dumps(state)},
        )
        response.raise_for_status()
    answers = Answers.model_validate(response.json()["answers"])
    return {"grounded": answers.grounded.noul, "useful": answers.useful.noul}
