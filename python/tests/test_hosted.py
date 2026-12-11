"""Verify the private hosted service through its ASGI and provider HTTP interfaces."""

import asyncio
import json

import httpx2
import pytest

from veritas_agent import model
from veritas_agent.server import app
from veritas_agent.workers_ai import WorkersAIModel

HEADERS = {"x-veritas-worker": "1"}
REVISION = "a" * 64


@pytest.fixture
def hosted(monkeypatch, tmp_path):
    release = tmp_path / "RELEASE"
    release.write_text(REVISION + "\n")
    monkeypatch.setenv("VERITAS_REVISION_FILE", str(release))
    monkeypatch.setenv("VERITAS_MODEL_PROVIDER", "workers-ai")
    monkeypatch.setenv("CLOUDFLARE_ACCOUNT_ID", "b" * 32)
    monkeypatch.setenv("CLOUDFLARE_API_TOKEN", "fixture-token")
    return release


def exercise(monkeypatch, provider, stream=False):
    def handle(request):
        assert request.url.host == "api.cloudflare.com"
        assert request.url.path == "/client/v4/accounts/" + ("b" * 32) + "/ai/v1/chat/completions"
        assert request.headers["authorization"] == "Bearer fixture-token"
        body = json.loads(request.content)
        assert body["model"] == WorkersAIModel.name
        assert body["max_tokens"] == 650 and "reasoning_effort" not in body
        if not stream:
            assert body["response_format"]["type"] == "json_schema"
            schema = body["response_format"]["json_schema"]
            assert schema["type"] == "object" and "schema" not in schema
            assert schema["properties"]["sources"]["items"]["enum"]
        else:
            assert "response_format" not in body
        return provider()

    def http_client(**options):
        assert options == {"trust_env": False, "follow_redirects": False}
        return httpx2.AsyncClient(transport=httpx2.MockTransport(handle), **options)

    monkeypatch.setattr(model, "DefaultAsyncHttpxClient", http_client)

    async def run():
        async with (
            app.router.lifespan_context(app),
            httpx2.AsyncClient(
                transport=httpx2.ASGITransport(app), base_url="http://localhost"
            ) as client,
        ):
            assert (await client.get("/revision", headers=HEADERS)).json() == {"revision": REVISION}
            assert (await client.get("/revision")).status_code == 403
            assert (
                await client.get("/revision", headers={**HEADERS, "origin": "https://test.example"})
            ).status_code == 403
            response = await client.post(
                "/answer", headers=HEADERS, json={"question": "What is a LIM?", "stream": stream}
            )
            assert response.status_code == 200
            events = [json.loads(line) for line in response.text.splitlines()]
            assert events[0] == {"type": "model_call"}
            done = events[-1]
            assert done["type"] == "done" and done["revision"] == REVISION
            assert "providerQuotaExceeded" not in done["reply"]
            return done

    return asyncio.run(run())


def test_hosted_provider_returns_checked_answer(hosted, monkeypatch):
    def success():
        return httpx2.Response(
            200,
            json={
                "object": "chat.completion",
                "id": "fixture",
                "created": 1,
                "model": WorkersAIModel.name,
                "choices": [
                    {
                        "index": 0,
                        "finish_reason": "stop",
                        "message": {
                            "role": "assistant",
                            "content": json.dumps(
                                {"sources": ["S1"], "answer": "Request the council file."}
                            ),
                        },
                    }
                ],
            },
        )

    done = exercise(monkeypatch, success)
    assert done["reply"]["mode"] == "assistant" and done["reply"]["citations"]
    assert "providerQuotaExceeded" not in done


@pytest.mark.parametrize(
    ("error", "quota"),
    [
        ({"code": 3036, "message": "Account limited"}, True),
        ({"message": "You have used up your daily free allocation of 10,000 neurons."}, True),
        ({"code": 429, "message": "Rate limited"}, False),
    ],
)
@pytest.mark.parametrize("stream", [False, True])
def test_daily_quota_is_distinguished_from_capacity_errors(
    hosted, monkeypatch, error, quota, stream
):
    def failed():
        if not stream:
            return httpx2.Response(429, json={"success": False, "errors": [error]})
        chunk = {
            "object": "chat.completion.chunk",
            "id": "fixture",
            "created": 1,
            "model": WorkersAIModel.name,
            "choices": [
                {
                    "index": 0,
                    "finish_reason": None,
                    "delta": {"role": "assistant", "content": '["S1"]\nRequest '},
                }
            ],
        }
        records = [chunk, {"error": error}]
        return httpx2.Response(
            200,
            headers={"content-type": "text/event-stream"},
            text="".join(f"data: {json.dumps(record)}\n\n" for record in records),
        )

    done = exercise(monkeypatch, failed, stream)
    assert done["reply"]["mode"] == "sources" and done["reply"]["citations"]
    assert bool(done.get("providerQuotaExceeded")) is quota


@pytest.mark.parametrize(
    ("variable", "value"),
    [
        ("VERITAS_MODEL_PROVIDER", "unknown"),
        ("CLOUDFLARE_ACCOUNT_ID", "bad/account"),
        ("CLOUDFLARE_API_TOKEN", "  "),
        ("VERITAS_REVISION_FILE", ""),
    ],
)
def test_hosted_configuration_fails_at_startup(hosted, monkeypatch, variable, value):
    monkeypatch.setenv(variable, value)

    async def run():
        async with app.router.lifespan_context(app):
            pytest.fail("Invalid configuration accepted")

    with pytest.raises(ValueError):
        asyncio.run(run())


def test_malformed_release_id_is_rejected(hosted):
    hosted.write_text("version-one")
    with pytest.raises(ValueError, match="SHA-256"):
        model.release_revision()
