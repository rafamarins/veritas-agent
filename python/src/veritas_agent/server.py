"""Private HTTP transport for the Worker. Browser requests go through /api/chat."""

import os
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from typing import TypeVar

from pydantic import ValidationError
from starlette.applications import Starlette
from starlette.middleware import Middleware
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, Response, StreamingResponse
from starlette.routing import Route

from .contracts import LIMITS, AskRequest, Input, ReviewRequest
from .events import answer_events
from .model import configured_model, release_revision
from .retrieval.catalogue import load_catalogue
from .review import review_topic

RequestBody = TypeVar("RequestBody", bound=Input)


@asynccontextmanager
async def lifespan(app: Starlette) -> AsyncGenerator[None, None]:
    app.state.revision = release_revision()
    load_catalogue()
    async with configured_model() as model:
        app.state.model = model
        yield


async def health(request: Request) -> Response:
    return Response(status_code=204)


def worker_request(request: Request) -> bool:
    return not request.headers.get("origin") and request.headers.get("x-veritas-worker") == "1"


async def revision(request: Request) -> Response:
    if not worker_request(request):
        return Response(status_code=403)
    return JSONResponse(
        {"revision": request.app.state.revision}, headers={"cache-control": "no-store"}
    )


async def parse_body(request: Request, schema: type[RequestBody]) -> RequestBody | Response:
    if not worker_request(request):
        return Response(status_code=403)
    if request.headers.get("content-type", "").split(";")[0] != "application/json":
        return Response(status_code=415)
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > LIMITS.agent_body_bytes:
            return Response(status_code=413)
        body.extend(chunk)
    try:
        return schema.model_validate_json(body)
    except ValidationError:
        return JSONResponse({"error": "Invalid agent request"}, status_code=400)


async def answer(request: Request) -> Response:
    query = await parse_body(request, AskRequest)
    if isinstance(query, Response):
        return query
    return StreamingResponse(
        answer_events(query, request.app.state.model, getattr(request.app.state, "revision", None)),
        media_type="application/x-ndjson",
        headers={"cache-control": "no-store"},
    )


async def review(request: Request) -> Response:
    query = await parse_body(request, ReviewRequest)
    if isinstance(query, Response):
        return query
    if query.topic not in load_catalogue().review_questions:
        return JSONResponse({"error": "Unknown guide topic"}, status_code=400)
    key = os.environ.get("TYPESAFE_API_KEY", "").strip()
    if not key:
        return JSONResponse({"code": "reviewer_unconfigured"}, status_code=503)
    try:
        result = await review_topic(query, request.app.state.model, key)
    except Exception:  # noqa: BLE001 -- provider errors and credentials stay private.
        return JSONResponse({"code": "review_failed"}, status_code=502)
    return JSONResponse(result, headers={"cache-control": "no-store"})


app = Starlette(
    routes=[
        Route("/health", health),
        Route("/revision", revision),
        Route("/answer", answer, methods=["POST"]),
        Route("/review", review, methods=["POST"]),
    ],
    middleware=[Middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])],
    lifespan=lifespan,
)
