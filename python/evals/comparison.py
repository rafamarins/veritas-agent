"""Compare local Ollama models on the same buyer questions, one JSON line per turn."""

import argparse
import asyncio
import json
from pathlib import Path
from time import perf_counter

import httpx2
from agents import Model

from veritas_agent.model import ollama_endpoint, ollama_model
from veritas_agent.retrieval.catalogue import load_catalogue

from .providers import ask_agent

SAMPLES = Path(__file__).parent / "datasets" / "comparison.json"


async def measure(model: Model, sample: dict) -> dict:
    first_text_ms = None
    started = perf_counter()

    def on_text(text: str) -> None:
        nonlocal first_text_ms
        if text and first_text_ms is None:
            first_text_ms = round((perf_counter() - started) * 1000)

    reply = await ask_agent(model, sample["question"], sample.get("history", []), on_text=on_text)
    return {
        "sample": sample["sample"],
        "firstTextMs": first_text_ms,
        "totalMs": round((perf_counter() - started) * 1000),
        "mode": reply["mode"],
        "answer": reply["answer"],
        "citations": [
            {"sourceId": citation["sourceId"], "quote": citation["quote"]}
            for citation in reply["citations"]
        ],
    }


async def compare(endpoint: str, names: list[str]) -> None:
    origin = ollama_endpoint(endpoint).removesuffix("/v1")
    samples = json.loads(SAMPLES.read_text(encoding="utf-8"))
    load_catalogue()
    async with httpx2.AsyncClient(timeout=120, trust_env=False, follow_redirects=False) as client:
        for name in names:
            warmup = await client.post(
                f"{origin}/api/chat", json={"model": name, "messages": [], "stream": False}
            )
            warmup.raise_for_status()
            if error := warmup.json().get("error"):
                raise RuntimeError(f"{name} warmup failed: {error}")
            async with ollama_model(origin, name) as model:
                for sample in samples:
                    result = await measure(model, sample)
                    print(json.dumps({"model": name, **result}, ensure_ascii=False), flush=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("endpoint", help="Loopback Ollama URL")
    parser.add_argument("models", nargs="+", help="Installed Ollama models, in comparison order")
    args = parser.parse_args()
    try:
        asyncio.run(compare(args.endpoint, args.models))
    except (ValueError, httpx2.HTTPError, RuntimeError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
