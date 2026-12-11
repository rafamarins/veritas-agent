"""Exercise the real SDK and its HTTP contract with fictional publisher passages."""

import asyncio
import json
from unittest.mock import AsyncMock

import httpx2 as httpx
import pytest
from agents import OpenAIChatCompletionsModel

from veritas_agent.answering import ask
from veritas_agent.answering.provider import VeritasModelClient


def source(source_id, kind, text, url):
    return {
        "sourceId": source_id,
        "kind": kind,
        "url": url,
        "publisher": f"Example {kind}",
        "title": "Fictional record",
        "section": "Records",
        "checkedOn": "2026-09-01",
        "text": text,
        "quote": text,
        "shortened": False,
    }


GUIDE = source("guide1", "guide", "Ask about the records.", "https://guide.example/")
PUBLISHER = source(
    "ref1", "reference", "The file contains the available plans.", "https://council.example/"
)
CONTEXT = {
    "question": "Which plan should I request?",
    "previous": [],
    "followUpGuide": {"id": "guide1", "referenceUrl": PUBLISHER["url"]},
    "linkedUrls": [PUBLISHER["url"]],
    "sources": [GUIDE, PUBLISHER],
    "language": "Spanish",
}


def exercise(chunks=None, *, draft=None, context=CONTEXT, finish_reason="stop"):
    requests, visible = [], []

    async def handle(req):
        body = json.loads(req.content)
        requests.append(body)
        common = {"id": "fixture", "created": 1, "model": "fixture"}
        if not body.get("stream"):
            return httpx.Response(
                200,
                json={
                    **common,
                    "object": "chat.completion",
                    "choices": [
                        {
                            "index": 0,
                            "message": {"role": "assistant", "content": json.dumps(draft)},
                            "finish_reason": finish_reason,
                        }
                    ],
                },
            )
        records = []
        for token in chunks:
            choice = {
                "index": 0,
                "delta": {"role": "assistant", "content": token},
                "finish_reason": None,
            }
            records.append({**common, "object": "chat.completion.chunk", "choices": [choice]})
        records.append(
            {
                **common,
                "object": "chat.completion.chunk",
                "choices": [{"index": 0, "delta": {}, "finish_reason": finish_reason}],
            }
        )
        return httpx.Response(
            200,
            text="".join(f"data: {json.dumps(r)}\n\n" for r in records) + "data: [DONE]\n\n",
            headers={"content-type": "text/event-stream"},
        )

    calls = AsyncMock()

    async def run():
        async def on_text(text):
            visible.append(text)

        async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as http:
            client = VeritasModelClient(
                base_url="https://model.example/v1",
                api_key="fixture",
                http_client=http,
                max_retries=0,
            )
            model = OpenAIChatCompletionsModel("fixture", client)
            return await ask(
                context,
                model,
                "source-first",
                on_model_call=calls,
                on_text=on_text if chunks is not None else None,
            )

    return asyncio.run(run()), requests, "".join(visible), calls.await_count


def test_structured_output_validates_source_and_attaches_companion():
    reply, requests, _, calls = exercise(
        draft={"answer": "Ask S1 about the records.", "sources": ["S1"]}
    )
    assert calls == len(requests) == 1
    (request,) = requests
    assert request["store"] is False
    assert request["response_format"]["type"] == "json_schema"
    source_keys = request["response_format"]["json_schema"]["schema"]["properties"]["sources"]
    assert source_keys["maxItems"] == 2
    assert source_keys["items"]["enum"] == ["S1", "S2"]
    assert "Spanish" in request["messages"][0]["content"]
    assert "Start with what the cited passage establishes" in request["messages"][0]["content"]
    assert "tools" not in request
    assert reply["mode"] == "assistant"
    assert reply["answer"] == "Ask Example guide about the records."
    assert [(c["sourceId"], c["quote"]) for c in reply["citations"]] == [
        ("guide1", GUIDE["quote"]),
        ("ref1", PUBLISHER["quote"]),
    ]


def test_stream_replaces_split_keys_and_checks_publisher_quotes():
    reply, requests, visible, calls = exercise(
        ['["S', '2"]\n', "S", "2 says “The file ", "contains the available plans.”"]
    )
    assert reply["mode"] == "assistant"
    assert (
        reply["answer"]
        == visible
        == "Example reference says “The file contains the available plans.”"
    )
    assert calls == len(requests) == 1


@pytest.mark.parametrize(
    ("chunks", "forbidden"),
    [
        (['["S999"]\nUnknown source.'], "Unknown"),
        (['["S1"]\nSee htt', "ps://example.org now."], "http"),
        (['["S1"]\nIt says “', "invented legal requirement”."], "invented"),
        (['["S2"]\nAsk S', "1."], "Example guide"),
    ],
)
def test_invalid_stream_returns_sources_without_releasing_unchecked_text(chunks, forbidden):
    reply, _, visible, _ = exercise(chunks)
    assert forbidden not in visible
    assert reply["mode"] == "sources"
    assert [c["sourceId"] for c in reply["citations"]] == ["guide1", "ref1"]


def test_no_evidence_and_no_model_skip_inference():
    assert exercise(context={**CONTEXT, "sources": []})[3] == 0
    callback = AsyncMock()
    reply = asyncio.run(ask(CONTEXT, None, on_model_call=callback))
    callback.assert_not_awaited()
    assert reply["mode"] == "sources"


def test_empty_keys_and_spurious_json_sources_are_not_model_answers():
    assert exercise(draft={"sources": [], "answer": "Unknown."})[0]["mode"] == "insufficient"
    assert exercise(draft={"sources": ["S3"], "answer": "Invented."})[0]["mode"] == "sources"


@pytest.mark.parametrize("reason", ["length", None])
def test_model_stops_before_accepting_completed_reply(reason):
    reply, *_ = exercise(['["S1"]\nThis was cut off before '], finish_reason=reason)
    assert reply["mode"] == "sources"
    reply, *_ = exercise(
        draft={"sources": ["S1"], "answer": "This looks valid."}, finish_reason=reason
    )
    assert reply["mode"] == "sources"


def test_overlong_source_list_does_not_reach_cache():
    reply, *_ = exercise(draft={"sources": ["S1", "S2", "S1"], "answer": "Read the records."})
    assert reply["mode"] == "sources"


def test_blank_citation_abstains_without_showing_model_prose():
    reply, _, visible, _ = exercise(['[""]\n', "A claim without a source."])
    assert reply["mode"] == "insufficient"
    assert reply["citations"] == []
    assert visible == ""
    assert exercise(['["S1",""]\nAn invalid mixed selection.'])[0]["mode"] == "sources"
