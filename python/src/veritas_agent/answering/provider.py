"""Require a successful provider finish before accepting or caching an answer."""

from collections.abc import AsyncIterator

from openai import AsyncOpenAI, AsyncStream
from openai.types.chat import ChatCompletion, ChatCompletionChunk

from ..ollama import OllamaContext


class CompletedChatStream(AsyncStream[ChatCompletionChunk]):
    async def __aiter__(self) -> AsyncIterator[ChatCompletionChunk]:
        stopped = False
        async for chunk in super().__aiter__():
            for choice in chunk.choices:
                if choice.index == 0 and choice.finish_reason is not None:
                    if choice.finish_reason != "stop":
                        raise ValueError("Incomplete model answer")
                    stopped = True
            yield chunk
        if not stopped:
            raise ValueError("Missing completion record")


class VeritasModelClient(AsyncOpenAI):
    def __init__(self, **kwargs):
        super().__init__(**kwargs)
        self._ollama = None
        if self.base_url.host in {"localhost", "127.0.0.1", "::1"}:
            origin = str(self.base_url.copy_with(path="/")).rstrip("/")
            self._ollama = OllamaContext(self._client, origin)

    async def post(self, path: str, **kwargs):
        if path == "/chat/completions" and self._ollama is not None:
            body = kwargs["body"]
            kwargs["body"] = {**body, "model": await self._ollama.select(body["model"])}

        # The SDK converts Chat Completions to Responses events, losing finish_reason.
        # Check the typed chunks before that conversion; the SDK still owns SSE and cleanup.
        if path == "/chat/completions" and kwargs.get("stream"):
            kwargs["stream_cls"] = CompletedChatStream
        result = await super().post(path, **kwargs)
        if isinstance(result, ChatCompletion) and (
            not result.choices or result.choices[0].finish_reason != "stop"
        ):
            raise ValueError("Incomplete model answer")
        return result
