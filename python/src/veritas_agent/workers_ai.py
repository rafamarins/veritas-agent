"""Cloudflare's OpenAI-compatible hosted model and daily allocation errors."""

import re

from agents import AgentOutputSchema, OpenAIChatCompletionsModel
from openai import APIError


class WorkersAIModel(OpenAIChatCompletionsModel):
    name = "@cf/meta/llama-3.3-70b-instruct-fp8-fast"

    def extra_body(self, output_type: AgentOutputSchema | type[str]) -> dict | None:
        # Native @cf models expect a bare JSON Schema within response_format.
        if isinstance(output_type, AgentOutputSchema):
            return {
                "response_format": {"type": "json_schema", "json_schema": output_type.json_schema()}
            }
        return None


def daily_allocation_exceeded(error: Exception) -> bool:
    if not isinstance(error, APIError):
        return False
    # Non-2xx REST responses wrap errors in a list. SSE errors expose the inner object.
    payload = error.body
    if isinstance(payload, dict):
        records = payload.get("errors", [payload])
    else:
        records = [payload]
    if not isinstance(records, list):
        return False
    for record in records:
        if isinstance(record, dict):
            if str(record.get("code")) == "3036":
                return True
            record = record.get("message")
        if isinstance(record, str) and re.match(
            r"^(3036:|You have used up your daily free allocation of 10,000 neurons\b)",
            record,
            re.IGNORECASE,
        ):
            return True
    return False
