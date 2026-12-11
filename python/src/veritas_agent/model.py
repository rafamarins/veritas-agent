"""Select the model provider once during application startup."""

import os
import re
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import urlsplit

from agents import Model, OpenAIChatCompletionsModel
from openai import DefaultAsyncHttpxClient

from .answering.provider import VeritasModelClient
from .workers_ai import WorkersAIModel


def release_revision() -> str | None:
    filename = os.environ.get("VERITAS_REVISION_FILE")
    if not filename:
        if os.environ.get("VERITAS_MODEL_PROVIDER") == "workers-ai":
            raise ValueError("VERITAS_REVISION_FILE is required for Workers AI")
        return None
    revision = Path(filename).read_text(encoding="ascii").strip()
    if not re.fullmatch(r"[0-9a-f]{64}", revision):
        raise ValueError("VERITAS_REVISION_FILE must contain a SHA-256 digest")
    return revision


def ollama_endpoint(endpoint: str) -> str:
    url = urlsplit(endpoint)
    if (
        url.scheme not in {"http", "https"}
        or url.hostname not in {"127.0.0.1", "localhost", "::1"}
        or url.username is not None
        or url.password is not None
    ):
        raise ValueError("OLLAMA_URL must be a loopback HTTP URL without credentials")
    return f"{url.scheme}://{url.netloc}/v1"


@asynccontextmanager
async def configured_model() -> AsyncGenerator[Model | None, None]:
    provider = os.environ.get("VERITAS_MODEL_PROVIDER", "ollama")
    if provider == "workers-ai":
        account = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "")
        token = os.environ.get("CLOUDFLARE_API_TOKEN", "").strip()
        if not re.fullmatch(r"[0-9a-fA-F]{32}", account) or not token:
            raise ValueError("Workers AI requires CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN")
        endpoint = f"https://api.cloudflare.com/client/v4/accounts/{account}/ai/v1"
        model_class, name = WorkersAIModel, WorkersAIModel.name
    elif provider == "ollama":
        url = os.environ.get("OLLAMA_URL")
        if not url:
            yield None
            return
        endpoint = ollama_endpoint(url)
        name = os.environ.get("OLLAMA_MODEL")
        if not name:
            raise ValueError("Set OLLAMA_MODEL when using OLLAMA_URL")
        model_class, token = OpenAIChatCompletionsModel, "ollama"
    else:
        raise ValueError("VERITAS_MODEL_PROVIDER must be ollama or workers-ai")

    async with VeritasModelClient(
        base_url=endpoint,
        api_key=token,
        max_retries=0,
        timeout=120,
        http_client=DefaultAsyncHttpxClient(follow_redirects=False, trust_env=False),
    ) as client:
        yield model_class(model=name, openai_client=client)
