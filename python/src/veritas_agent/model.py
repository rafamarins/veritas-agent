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


def _model_client(endpoint: str, token: str) -> VeritasModelClient:
    return VeritasModelClient(
        base_url=endpoint,
        api_key=token,
        max_retries=0,
        timeout=120,
        http_client=DefaultAsyncHttpxClient(follow_redirects=False, trust_env=False),
    )


@asynccontextmanager
async def ollama_model(endpoint: str, name: str) -> AsyncGenerator[Model, None]:
    """Use the same local model settings for the preview and in-process evaluations."""
    base_url = ollama_endpoint(endpoint)
    if not name:
        raise ValueError("Set OLLAMA_MODEL when using OLLAMA_URL")
    async with _model_client(base_url, "ollama") as client:
        yield OpenAIChatCompletionsModel(model=name, openai_client=client)


@asynccontextmanager
async def configured_model() -> AsyncGenerator[Model | None, None]:
    provider = os.environ.get("VERITAS_MODEL_PROVIDER", "ollama")
    if provider == "workers-ai":
        account = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "")
        token = os.environ.get("CLOUDFLARE_API_TOKEN", "").strip()
        if not re.fullmatch(r"[0-9a-fA-F]{32}", account) or not token:
            raise ValueError("Workers AI requires CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN")
        endpoint = f"https://api.cloudflare.com/client/v4/accounts/{account}/ai/v1"
        async with _model_client(endpoint, token) as client:
            yield WorkersAIModel(model=WorkersAIModel.name, openai_client=client)
    elif provider == "ollama":
        url = os.environ.get("OLLAMA_URL")
        if not url:
            yield None
            return
        async with ollama_model(url, os.environ.get("OLLAMA_MODEL", "")) as model:
            yield model
    else:
        raise ValueError("VERITAS_MODEL_PROVIDER must be ollama or workers-ai")
