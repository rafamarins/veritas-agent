"""Exercise private public-guide reviews without making external requests."""

import asyncio
import json

import httpx2
import pytest

from veritas_agent import review
from veritas_agent.retrieval.catalogue import load_catalogue
from veritas_agent.review.decision import review_decision
from veritas_agent.review.jev import cited_passages
from veritas_agent.server import app

HEADERS = {"x-veritas-worker": "1"}
QUERY = {"topic": "inspect-1", "style": "source-first"}


def post(body, headers=HEADERS):
    async def run():
        transport = httpx2.ASGITransport(app=app)
        async with httpx2.AsyncClient(transport=transport, base_url="http://localhost") as client:
            return await client.post("/review", json=body, headers=headers)

    return asyncio.run(run())


@pytest.fixture
def configured(monkeypatch):
    monkeypatch.setenv("TYPESAFE_API_KEY", "fixture-only")
    monkeypatch.setattr(app.state, "model", None, raising=False)
    generated = []

    async def answer(context, model, style):
        generated.append((context["question"], context["previous"], style))
        passage = context["sources"][0]
        return {
            "mode": "assistant",
            "answer": "Ask the council.",
            "citations": [{"sourceId": passage["sourceId"], "quote": passage["text"]}],
        }

    monkeypatch.setattr(review, "ask", answer)
    return generated


def mock_jev(monkeypatch, handle):
    def client(**options):
        assert options["follow_redirects"] is False
        assert options["trust_env"] is False
        return httpx2.AsyncClient(transport=httpx2.MockTransport(handle), **options)

    monkeypatch.setattr(review, "DefaultAsyncHttpxClient", client)


def test_review_only_accepts_a_public_topic_and_style(configured, monkeypatch):
    mock_jev(monkeypatch, lambda _: pytest.fail("Unexpected Jev call"))
    assert post(QUERY, {}).status_code == 403
    assert post(QUERY, {**HEADERS, "origin": "https://example.org"}).status_code == 403
    for extra in ("question", "history", "sources", "answer", "endpoint"):
        assert post({**QUERY, extra: "Private turn"}).status_code == 400
    assert post({**QUERY, "topic": "Private turn"}).status_code == 400
    assert post({**QUERY, "style": "custom"}).status_code == 400
    monkeypatch.delenv("TYPESAFE_API_KEY")
    response = post(QUERY)
    assert response.status_code == 503 and response.json()["code"] == "reviewer_unconfigured"
    assert not configured


def test_review_sends_only_public_replays_and_matching_evidence(configured, monkeypatch):
    calls = []

    def handle(request):
        calls.append(request)
        scores = (0.85, 0.75) if len(calls) == 1 else (0.9, 0.85)
        return httpx2.Response(
            200, json={"answers": {"grounded": {"noul": scores[0]}, "useful": {"noul": scores[1]}}}
        )

    mock_jev(monkeypatch, handle)
    response = post(QUERY)
    assert response.status_code == 200
    result = response.json()
    question = load_catalogue().review_questions["inspect-1"]
    passage = review.context_for([], question)["sources"][0]
    assert configured == [(question, [], "source-first"), (question, [], "standard")]
    assert len(calls) == 2
    for request in calls:
        assert str(request.url) == "https://api.typesafe.ai/v1/systemone"
        assert request.headers["authorization"] == "Bearer fixture-only"
        body = json.loads(request.content)
        assert body["model"] == "jev-1.14.0"
        assert set(body["questions"]) == {"grounded", "useful"}
        assert json.loads(body["state"]) == {
            "question": question,
            "answer": "Ask the council.",
            "evidence": [passage["text"]],
        }
    assert result["topic"] == "inspect-1" and result["decision"] == "promote"
    assert result["current"] == {
        "style": "source-first",
        "sourceIds": [passage["sourceId"]],
        "answer": "Ask the council.",
        "mode": "assistant",
        "judgeModel": "jev-1.14.0",
        "scores": {"grounded": 0.85, "useful": 0.75},
    }
    assert result["alternate"]["style"] == "standard"
    assert result["alternate"]["scores"] == {"grounded": 0.9, "useful": 0.85}


@pytest.mark.parametrize("status, score", [(302, 1), (500, 1), (200, True), (200, "1"), (200, 1.1)])
def test_failure_never_returns_credentials_or_a_partial_decision(
    configured, monkeypatch, status, score
):
    def handle(request):
        return httpx2.Response(
            status,
            json={"answers": {"grounded": {"noul": score}, "useful": {"noul": 1}}},
            headers={"location": "https://example.org/fixture-only"},
        )

    mock_jev(monkeypatch, handle)
    response = post(QUERY)
    assert response.status_code == 502 and response.json() == {"code": "review_failed"}
    assert len(configured) == 1


def test_grouped_quotes_must_all_match_the_correct_source():
    context = {
        "previous": [],
        "sources": [
            {"sourceId": "a", "text": "Council file."},
            {"sourceId": "a", "text": "Check the plans."},
            {"sourceId": "b", "text": "Different source."},
        ],
    }
    extra = {"quote": "plans"}
    citation = {"sourceId": "a", "quote": "file", "additionalQuotes": [extra]}
    reply = {"mode": "assistant", "citations": [citation]}
    assert cited_passages(context, reply) == ["Council file.", "Check the plans."]
    assert not cited_passages({**context, "previous": [{"question": "private"}]}, reply)
    assert not cited_passages(context, {**reply, "mode": "sources"})
    for quote in ("Different source.", "", "invented"):
        extra["quote"] = quote
        assert not cited_passages(context, reply)


@pytest.mark.parametrize(
    "current, alternate, expected",
    [
        ((0.6, 0.7), None, "needs-review"),
        ((0.6, 0.7), (0.8, 1), "needs-review"),
        ((0.94, 0.8), (0.93, 0.99), "keep"),
        ((0.9, 0.85), (0.93, 0.88), "keep"),
        ((0.6, 0.7), (0.94, 0.9), "promote"),
        ((0.85, 0.75), (0.9, 0.84999), "keep"),
        ((0.85, 0.75), (0.9, 0.85), "promote"),
        (None, (0.85, 0.75), "promote"),
        (None, (0.85, 0.74999), "needs-review"),
    ],
)
def test_style_thresholds(current, alternate, expected):
    def scores(pair):
        return {"grounded": pair[0], "useful": pair[1]} if pair else None

    assert review_decision(scores(current), scores(alternate)) == expected
