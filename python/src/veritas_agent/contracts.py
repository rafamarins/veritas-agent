"""Public chat and feedback inputs and private Worker-to-agent requests."""

from dataclasses import dataclass
from typing import Annotated, Literal

from pydantic import (
    AfterValidator,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    field_validator,
)


@dataclass(frozen=True)
class RequestLimits:
    question: int = 2000
    history: int = 8
    recent_turns: int = 6
    previous_question: int = 750
    previous_answer: int = 950
    citations: int = 3
    source_id: int = 65
    body_bytes: int = 32 * 1024
    agent_body_bytes: int = 64 * 1024
    stream_record: int = 64 * 1024


LIMITS = RequestLimits()
UUID_PATTERN = (
    r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$"
)
SOURCE_PATTERN = r"^[a-zA-Z0-9/-]+$"
Style = Literal["standard", "source-first"]
TurnId = Annotated[str, Field(pattern=UUID_PATTERN)]
SourceKey = Annotated[str, Field(pattern=SOURCE_PATTERN, max_length=LIMITS.source_id)]


def utf16_length(text: str) -> int:
    """Match HTML maxlength and JavaScript string lengths, including emoji."""
    return len(text.encode("utf-16-le")) // 2


def bounded_text(limit: int) -> AfterValidator:
    def check(text: str) -> str:
        if utf16_length(text) > limit:
            raise ValueError(f"Text exceeds {limit} UTF-16 code units")
        return text

    return AfterValidator(check)


# Unicode White_Space plus the byte order mark stripped by JavaScript trim().
QUESTION_PADDING = (
    "\t\n\v\f\r \u0085\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005"
    "\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"
)


def trim_question(value: object) -> object:
    return value.strip(QUESTION_PADDING) if isinstance(value, str) else value


Question = Annotated[
    str,
    Field(min_length=1, max_length=LIMITS.question),
    BeforeValidator(trim_question),
    bounded_text(LIMITS.question),
]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Turn(Input):
    id: TurnId
    question: Annotated[
        str, Field(max_length=LIMITS.previous_question), bounded_text(LIMITS.previous_question)
    ]
    answer: Annotated[
        str, Field(max_length=LIMITS.previous_answer), bounded_text(LIMITS.previous_answer)
    ]


class ChatTurn(Turn):
    sourceIds: Annotated[list[SourceKey], Field(max_length=LIMITS.citations)]


class ChatRequest(Input):
    question: Question
    history: Annotated[list[ChatTurn], Field(max_length=LIMITS.history)] = Field(
        default_factory=list
    )
    cache: Literal["default", "bypass"] = "default"


class FeedbackRequest(Input):
    receipt: TurnId
    vote: Literal[-1, 0, 1]

    @field_validator("vote", mode="before")
    @classmethod
    def reject_boolean(cls, value: object) -> object:
        if isinstance(value, bool):
            raise ValueError("Expected a numeric vote")  # noqa: TRY004 - Pydantic catches ValueError
        return value


class SourceId(Input):
    sourceId: SourceKey


class PreviousTurn(Turn):
    citations: Annotated[list[SourceId], Field(max_length=LIMITS.citations)]


class AskRequest(Input):
    question: Question
    history: Annotated[list[PreviousTurn], Field(max_length=LIMITS.history)] = Field(
        default_factory=list
    )
    style: Style = "standard"
    policies: dict[str, Style] = Field(default_factory=dict)
    stream: bool = False


class ReviewRequest(Input):
    topic: Annotated[str, Field(min_length=1, max_length=LIMITS.source_id)]
    style: Style
