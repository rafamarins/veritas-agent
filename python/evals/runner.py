"""Evaluate fictional buyer turns against a local preview or an in-process Ollama agent."""

import argparse
import asyncio
import json
import os
from collections.abc import Awaitable, Callable
from functools import partial
from pathlib import Path

import httpx2

from veritas_agent.model import ollama_model

from .grading import grade
from .providers import ask_agent, ask_preview, preview_endpoint

DATASET = Path(__file__).parent / "datasets" / "cases.json"
Provider = Callable[[str, list[dict]], Awaitable[dict]]


async def evaluate(cases: list[dict], ask: Provider) -> list[dict]:
    results = []
    for case in cases:
        description = case["description"]
        inputs = case["vars"]
        try:
            reply = await ask(inputs["question"], inputs.get("history", []))
            failures = grade(case, reply)
        except (httpx2.HTTPError, ValueError, KeyError, TypeError, TimeoutError) as error:
            result = {"status": "error", "error": str(error) or type(error).__name__}
        else:
            result = {
                "status": "failed" if failures else "passed",
                "failures": failures,
                "reply": reply,
            }
        results.append({"description": description, **result})
        print(f"{result['status']:>6}  {description}", flush=True)
        if result["status"] == "error":
            print(f"        {result['error']}")
        for failure in result.get("failures", []):
            print(f"        {failure}")
    return results


async def run(cases: list[dict], model_name: str | None) -> list[dict]:
    if model_name:
        endpoint = os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434")
        async with ollama_model(endpoint, model_name) as model:
            return await evaluate(cases, partial(ask_agent, model))
    print(f"Testing {preview_endpoint()}", flush=True)
    async with httpx2.AsyncClient(trust_env=False) as client:
        return await evaluate(cases, partial(ask_preview, client))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", help="Run the agent directly with this local Ollama model")
    parser.add_argument("--output", type=Path, help="Write a JSON report including replies")
    parser.add_argument("--filter", help="Match text in the case description, ignoring case")
    args = parser.parse_args()
    cases = json.loads(DATASET.read_text(encoding="utf-8"))
    if args.filter:
        cases = [c for c in cases if args.filter.casefold() in c["description"].casefold()]
    if args.model:
        excluded = [c for c in cases if c["metadata"].get("requiresWorker")]
        for case in excluded:
            print("Worker only:", case["description"])
        cases = [c for c in cases if not c["metadata"].get("requiresWorker")]
    if not cases:
        parser.error("No matching cases for this target")
    try:
        results = asyncio.run(run(cases, args.model))
    except ValueError as error:
        parser.error(str(error))
    counts = {
        status: sum(row["status"] == status for row in results)
        for status in ("passed", "failed", "error")
    }
    errors = counts["error"]
    error_label = "error" if errors == 1 else "errors"
    print(f"{counts['passed']} passed, {counts['failed']} failed, {errors} {error_label}")
    if args.output:
        report = {"target": args.model or "preview", "counts": counts, "results": results}
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(
            json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
    return int(counts["passed"] != len(results))


if __name__ == "__main__":
    raise SystemExit(main())
