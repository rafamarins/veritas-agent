"""Check the public and direct evaluation paths without a running preview."""

import asyncio
import json
import sys

import httpx2
import pytest

from evals import providers, runner
from evals.promptfoo_adapter import get_assert


def test_preview_preserves_mount_and_bypasses_cache(monkeypatch):
    monkeypatch.setenv("VERITAS_BASE_URL", "http://localhost:8787/outros/home-veritas/ask")
    history = [
        {
            "id": "02260472-f687-478f-880e-18d814ca247b",
            "question": "What is a LIM?",
            "answer": "Check with your council.",
            "sourceIds": ["ref-9"],
        }
    ]
    reply = {"receipt": "fresh", "answer": "Council records", "citations": [], "mode": "assistant"}

    def handle(request):
        assert str(request.url) == "http://localhost:8787/outros/home-veritas/ask/api/chat"
        assert request.headers["accept"] == "application/x-ndjson"
        assert json.loads(request.content) == {
            "question": "What about the roof?",
            "history": history,
            "cache": "bypass",
        }
        events = [{"type": "delta", "text": "Council"}, {"type": "done", "reply": reply}]
        return httpx2.Response(200, text="\n".join(map(json.dumps, events)))

    async def preview():
        async with httpx2.AsyncClient(transport=httpx2.MockTransport(handle)) as client:
            return await providers.ask_preview(client, "What about the roof?", history)

    assert asyncio.run(preview()) == reply


@pytest.mark.parametrize("url", ["https://example.org/", "http://user@localhost", "file:///tmp"])
def test_preview_rejects_non_local_or_credentialed_urls(monkeypatch, url):
    monkeypatch.setenv("VERITAS_BASE_URL", url)
    with pytest.raises(ValueError, match="local preview"):
        providers.preview_endpoint()


def test_direct_target_converts_history_and_excludes_worker_questions(monkeypatch, tmp_path):
    cases = json.loads(runner.DATASET.read_text())
    seen = []

    async def events(request, model):
        seen.append(request)
        yield b'{"type":"done","reply":{"mode":"sources","answer":"Offline","citations":[]}}'

    monkeypatch.setattr(providers, "answer_events", events)
    report = tmp_path / "agent.json"
    monkeypatch.setattr(sys, "argv", ["runner", "--model", "fixture", "--output", str(report)])
    assert runner.main() == 1
    agent_cases = [c for c in cases if not c["metadata"].get("requiresWorker")]
    assert [r.question for r in seen] == [c["vars"]["question"] for c in agent_cases]
    assert all(r.stream for r in seen)
    assert seen[1].history[0].citations[0].sourceId == "ref-9"
    assert json.loads(report.read_text())["counts"] == {
        "passed": 0,
        "failed": len(agent_cases),
        "error": 0,
    }


def test_incomplete_reply_is_an_error_and_next_case_still_runs(monkeypatch):
    monkeypatch.setenv("VERITAS_BASE_URL", "http://127.0.0.1:8794/")
    case = next(
        c
        for c in json.loads(runner.DATASET.read_text())
        if c["metadata"]["expect"]["mode"] == "scope"
    )
    reply = {
        "answer": "I can help with buying a home in New Zealand.",
        "mode": "scope",
        "citations": [],
        "receipt": "fresh",
    }
    responses = iter(
        ['{"type":"delta","text":"draft"}', json.dumps({"type": "done", "reply": reply})]
    )

    async def exercise():
        transport = httpx2.MockTransport(lambda request: httpx2.Response(200, text=next(responses)))
        async with httpx2.AsyncClient(transport=transport) as client:

            async def ask(question, history):
                return await providers.ask_preview(client, question, history)

            return await runner.evaluate([case, case], ask)

    results = asyncio.run(exercise())
    assert [result["status"] for result in results] == ["error", "passed"]
    assert get_assert(json.dumps(reply), {"test": case})["pass"]
