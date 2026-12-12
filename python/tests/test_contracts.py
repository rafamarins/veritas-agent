"""Check the public, private and generated TypeScript request contracts together."""

import json

import pytest
from pydantic import ValidationError

from veritas_agent.contracts import (
    LIMITS,
    AskRequest,
    ChatRequest,
    ChatTurn,
    FeedbackRequest,
    PreviousTurn,
    utf16_length,
)
from veritas_tools import ROOT
from veritas_tools.contracts import render, write_contracts

ID = "c3962d54-8a07-4e10-b440-08e50caaf136"


def test_typescript_matches_the_pydantic_inputs():
    assert (ROOT / "pages/client/contracts.ts").read_text(encoding="utf-8") == render()


@pytest.mark.parametrize("model", [ChatRequest, AskRequest])
def test_questions_use_html_length_and_reject_unknown_fields(model):
    question = "🏠" * (LIMITS.question // 2)
    assert utf16_length(question) == LIMITS.question
    assert model.model_validate({"question": f" {question} "}).question == question
    for invalid in (question + "a", "   ", "\u0085", "\ufeff", "\ud800"):
        with pytest.raises(ValidationError):
            model.model_validate({"question": invalid})
    with pytest.raises(ValidationError):
        model.model_validate({"question": "What happens next?", "unexpected": True})


@pytest.mark.parametrize(
    ("model", "turn", "field", "citation"),
    [
        (ChatRequest, ChatTurn, "sourceIds", "ref-1"),
        (AskRequest, PreviousTurn, "citations", {"sourceId": "ref-1"}),
    ],
)
def test_history_caps_match_on_both_sides(model, turn, field, citation):
    row = {
        "id": ID,
        "question": "a" * LIMITS.previous_question,
        "answer": "🏠" * (LIMITS.previous_answer // 2),
        field: [citation] * LIMITS.citations,
    }
    request = {"question": "How do I check?", "history": [row] * LIMITS.history}
    assert len(model.model_validate_json(json.dumps(request)).history) == LIMITS.history
    with pytest.raises(ValidationError):
        model.model_validate({**request, "history": [row] * (LIMITS.history + 1)})
    for change in (
        {"id": "invalid"},
        {"question": row["question"] + "a"},
        {"answer": row["answer"] + "a"},
        {field: [citation] * (LIMITS.citations + 1)},
    ):
        with pytest.raises(ValidationError):
            turn.model_validate({**row, **change})


def test_vote_and_history_ids_cannot_be_coerced():
    for vote in (-1, 0, 1):
        assert FeedbackRequest.model_validate({"receipt": ID, "vote": vote}).vote == vote
    for vote in (True, False, "1", -2):
        with pytest.raises(ValidationError):
            FeedbackRequest.model_validate({"receipt": ID, "vote": vote})
    for source in ("", "not an id", "z" * (LIMITS.source_id + 1)):
        with pytest.raises(ValidationError):
            ChatTurn.model_validate({"id": ID, "question": "", "answer": "", "sourceIds": [source]})


def test_check_mode_fails_before_writing_a_stale_contract(tmp_path):
    target = tmp_path / "pages/client/contracts.ts"
    target.parent.mkdir(parents=True)
    target.write_text("old")
    with pytest.raises(SystemExit, match="Stale request contract"):
        write_contracts(tmp_path, check=True)
    assert target.read_text() == "old"
    write_contracts(tmp_path)
    write_contracts(tmp_path, check=True)
