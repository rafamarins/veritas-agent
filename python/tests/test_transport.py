import asyncio

import httpx2
import pytest

from veritas_agent import events
from veritas_agent.contracts import AskRequest
from veritas_agent.server import app

HEADERS = {"x-veritas-worker": "1"}


def test_private_endpoint_rejects_browser_requests_and_client_supplied_evidence():
    async def run():
        transport = httpx2.ASGITransport(app=app)
        async with httpx2.AsyncClient(transport=transport, base_url="http://localhost") as client:
            body = {"question": "What is a LIM?"}
            assert (await client.post("/answer", json=body)).status_code == 403
            assert (
                await client.post(
                    "/answer",
                    json=body,
                    headers={
                        **HEADERS,
                        "origin": "http://localhost",
                    },
                )
            ).status_code == 403
            response = await client.post("/answer", json={**body, "sources": []}, headers=HEADERS)
            assert response.status_code == 400
            oversized = b" " * 65537
            response = await client.post(
                "/answer",
                content=oversized,
                headers={
                    **HEADERS,
                    "content-type": "application/json",
                },
            )
            assert response.status_code == 413

    asyncio.run(run())


def test_client_disconnect_cancels_active_generation(monkeypatch):
    async def run():
        cancelled = asyncio.Event()

        async def wait_for_model(context, model, style, *, on_model_call, on_text):
            try:
                await on_model_call()
                await asyncio.Future()
            finally:
                cancelled.set()

        monkeypatch.setattr(events, "ask", wait_for_model)
        stream = events.answer_events(AskRequest(question="What is a LIM?"), None)
        assert b"model_call" in await anext(stream)
        await stream.aclose()
        assert cancelled.is_set()

    asyncio.run(run())


@pytest.mark.parametrize("url", ["http://example.org", "http://user@127.0.0.1"])
def test_model_client_requires_a_loopback_endpoint(monkeypatch, url):
    from veritas_agent.model import configured_model

    monkeypatch.setenv("OLLAMA_URL", url)

    async def run():
        async with configured_model():
            pytest.fail("Invalid model endpoint was accepted")

    with pytest.raises(ValueError, match="loopback"):
        asyncio.run(run())
