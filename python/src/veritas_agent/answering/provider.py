"""Require a successful provider finish before accepting or caching an answer."""

from collections.abc import AsyncIterator

from openai import AsyncOpenAI, AsyncStream
from openai.types.chat import ChatCompletion, ChatCompletionChunk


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
    async def post(self, path: str, **kwargs):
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
