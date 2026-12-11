"""Select a local Ollama model with the context capacity used by Veritas."""

import asyncio
import re

from openai import DefaultAsyncHttpxClient

CONTEXT_LENGTH = 16_384


def configured_context(details: dict) -> int:
    # Recent servers report the resolved per-request limit. Older versions expose
    # explicit Modelfile parameters separately from the model's trained maximum.
    serving = details.get("serving_context_length")
    if isinstance(serving, int) and serving > 0:
        return serving
    parameter = re.search(r"^num_ctx\s+(\d+)\s*$", details.get("parameters", ""), re.MULTILINE)
    return int(parameter[1]) if parameter else 0


class OllamaContext:
    """Check once per sidecar and retry after a failed setup or local outage."""

    def __init__(self, client: DefaultAsyncHttpxClient, origin: str):
        self._client = client
        self._origin = origin
        self._ready_models: dict[str, str] = {}
        self._setup_lock = asyncio.Lock()

    async def select(self, name: str) -> str:
        async with self._setup_lock:
            if name not in self._ready_models:
                self._ready_models[name] = await self._prepare(name)
            return self._ready_models[name]

    async def _prepare(self, name: str) -> str:
        show = await self._client.post(self._origin + "/api/show", json={"model": name})
        show.raise_for_status()
        details = show.json()
        info = details.get("model_info", {})
        maximum = info.get(f"{info.get('general.architecture')}.context_length")
        if isinstance(maximum, int) and 0 < maximum < CONTEXT_LENGTH:
            raise ValueError("Ollama model supports fewer than 16,384 context tokens")
        if configured_context(details) >= CONTEXT_LENGTH:
            return name

        tags = await self._client.get(self._origin + "/api/tags")
        tags.raise_for_status()
        tagged_name = name if ":" in name.rsplit("/", 1)[-1] else name + ":latest"
        digest = next((m["digest"] for m in tags.json()["models"] if m["name"] == tagged_name), "")
        if not re.fullmatch(r"[a-f0-9]{64}", digest):
            raise ValueError("Could not identify the installed Ollama model")
        alias = f"veritas-ctx16k:{digest}"
        # Reusing the source manifest digest as the tag picks up a later pull of the base model.
        existing = await self._client.post(self._origin + "/api/show", json={"model": alias})
        if existing.status_code == 404:
            created = await self._client.post(
                self._origin + "/api/create",
                json={
                    "model": alias,
                    "from": name,
                    "parameters": {"num_ctx": CONTEXT_LENGTH},
                    "stream": False,
                },
            )
            created.raise_for_status()
            existing = await self._client.post(self._origin + "/api/show", json={"model": alias})
        existing.raise_for_status()
        if configured_context(existing.json()) < CONTEXT_LENGTH:
            raise ValueError("Ollama could not confirm the 16,384-token context window")
        return alias
