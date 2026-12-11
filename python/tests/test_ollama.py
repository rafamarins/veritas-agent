import asyncio
import json

import httpx2
import pytest

from veritas_agent.answering.provider import VeritasModelClient
from veritas_agent.ollama import configured_context


@pytest.mark.parametrize(
    ("details", "expected"),
    [
        ({"model_info": {"llama.context_length": 131072}}, 0),
        ({"parameters": "temperature 0\nnum_ctx        16384\nstop foo"}, 16384),
        ({"serving_context_length": 4096, "parameters": "num_ctx 65536"}, 4096),
    ],
)
def test_configured_context(details, expected):
    assert configured_context(details) == expected


def test_sdk_uses_verified_model_for_json_and_streaming():
    digest = "a" * 64
    alias = f"veritas-ctx16k:{digest}"
    created = []
    completed = []

    def handle(request):
        path = request.url.path
        if path == "/api/tags":
            return httpx2.Response(
                200, json={"models": [{"name": "buyer:latest", "digest": digest}]}
            )
        body = json.loads(request.content)
        if path == "/api/show":
            if body["model"] == "buyer":
                return httpx2.Response(200, json={"serving_context_length": 4096})
            assert body["model"] == alias
            if not created:
                return httpx2.Response(404, json={"error": "missing"})
            return httpx2.Response(200, json={"parameters": "num_ctx 16384"})
        if path == "/api/create":
            assert body == {
                "model": alias,
                "from": "buyer",
                "parameters": {"num_ctx": 16384},
                "stream": False,
            }
            created.append(alias)
            return httpx2.Response(200, json={"status": "success"})
        assert path == "/v1/chat/completions" and body["model"] == alias
        completed.append(body["stream"])
        record = {"id": "test", "created": 1, "model": alias}
        if body["stream"]:
            record.update(
                object="chat.completion.chunk",
                choices=[{"index": 0, "finish_reason": "stop", "delta": {"content": "Done"}}],
            )
            return httpx2.Response(
                200,
                headers={"content-type": "text/event-stream"},
                text=f"data: {json.dumps(record)}\n\ndata: [DONE]\n\n",
            )
        record.update(
            object="chat.completion",
            choices=[
                {
                    "index": 0,
                    "finish_reason": "stop",
                    "message": {"role": "assistant", "content": "Done"},
                }
            ],
        )
        return httpx2.Response(200, json=record)

    async def turn(stream):
        async with VeritasModelClient(
            base_url="http://localhost/v1",
            api_key="ollama",
            http_client=httpx2.AsyncClient(transport=httpx2.MockTransport(handle)),
        ) as client:
            result = await client.chat.completions.create(model="buyer", messages=[], stream=stream)
            if stream:
                assert [chunk async for chunk in result]

    asyncio.run(turn(False))
    asyncio.run(turn(True))
    assert created == [alias]
    assert completed == [False, True]


def test_unverified_context_blocks_inference_and_retries_after_recovery():
    capacity = 4096
    calls = []

    def handle(request):
        calls.append(request.url.path)
        if request.url.path == "/api/tags":
            return httpx2.Response(200, json={"models": [{"name": "buyer:7b", "digest": "b" * 64}]})
        assert request.url.path == "/api/show"
        return httpx2.Response(200, json={"serving_context_length": capacity})

    async def run():
        nonlocal capacity
        async with VeritasModelClient(
            base_url="http://127.0.0.1/v1",
            api_key="ollama",
            http_client=httpx2.AsyncClient(transport=httpx2.MockTransport(handle)),
        ) as client:
            with pytest.raises(ValueError, match="could not confirm"):
                await client.chat.completions.create(model="buyer:7b", messages=[])
            assert calls == ["/api/show", "/api/tags", "/api/show"]
            capacity = 32768
            assert await client._ollama.select("buyer:7b") == "buyer:7b"
            assert await client._ollama.select("buyer:7b") == "buyer:7b"
            assert calls[3:] == ["/api/show"]

    asyncio.run(run())
