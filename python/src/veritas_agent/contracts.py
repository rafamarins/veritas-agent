"""Private Worker-to-agent request. Public HTTP limits are enforced at the edge."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

Style = Literal["standard", "source-first"]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SourceId(Input):
    sourceId: Annotated[str, Field(pattern=r"^[a-zA-Z0-9/-]{1,65}$")]


class PreviousTurn(Input):
    id: Annotated[
        str,
        Field(pattern=r"(?i)^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$"),
    ]
    question: Annotated[str, Field(max_length=750)]
    answer: Annotated[str, Field(max_length=950)]
    citations: Annotated[list[SourceId], Field(max_length=3)]


class AskRequest(Input):
    question: Annotated[str, Field(min_length=1, max_length=2000)]
    history: Annotated[list[PreviousTurn], Field(max_length=8)] = Field(default_factory=list)
    style: Style = "standard"
    policies: dict[str, Style] = Field(default_factory=dict)
    stream: bool = False


class ReviewRequest(Input):
    topic: Annotated[str, Field(min_length=1, max_length=65)]
    style: Style
