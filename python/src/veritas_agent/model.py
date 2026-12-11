"""Configure the SDK's chat-completions adapter for the local Ollama server."""

import os
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from urllib.parse import urlsplit

from agents import Model, OpenAIChatCompletionsModel
from openai import DefaultAsyncHttpxClient

from .answering.provider import VeritasModelClient


@asynccontextmanager
async def configured_model() -> AsyncGenerator[Model | None, None]:
    endpoint = os.environ.get("OLLAMA_URL")
    if not endpoint:
        yield None
        return

    url = urlsplit(endpoint)
    if (
        url.scheme not in {"http", "https"}
        or url.hostname not in {"127.0.0.1", "localhost", "::1"}
        or url.username is not None
        or url.password is not None
    ):
        raise ValueError("OLLAMA_URL must be a loopback HTTP URL without credentials")
    name = os.environ.get("OLLAMA_MODEL")
    if not name:
        raise ValueError("Set OLLAMA_MODEL when using OLLAMA_URL")

    async with VeritasModelClient(
        base_url=f"{url.scheme}://{url.netloc}/v1",
        api_key="ollama",
        max_retries=0,
        timeout=120,
        http_client=DefaultAsyncHttpxClient(follow_redirects=False, trust_env=False),
    ) as client:
        yield OpenAIChatCompletionsModel(model=name, openai_client=client)
