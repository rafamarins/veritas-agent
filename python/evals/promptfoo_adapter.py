"""Promptfoo provider and assertion for the local buyer evaluation suite."""

import json

import httpx2

from evals.grading import grade
from evals.providers import ask_preview


async def call_api(prompt, options, context):
    async with httpx2.AsyncClient(trust_env=False) as client:
        reply = await ask_preview(client, prompt, context["vars"].get("history", []))
    return {"output": json.dumps(reply, ensure_ascii=False)}


def get_assert(output, context):
    failures = grade(context["test"], json.loads(output))
    return {
        "pass": not failures,
        "score": 0 if failures else 1,
        "reason": "; ".join(failures) or "Met case expectations",
    }
