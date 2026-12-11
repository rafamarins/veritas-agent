FROM python:3.13-slim-bookworm@sha256:f0fa218d5b06f9b9235024fa061cde2cb141f726de52134471053d2d9b5324a3 AS base
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1

FROM base AS build
COPY --from=ghcr.io/astral-sh/uv:0.12.17@sha256:10787c682e4184e4f290de1171fd4703dc63de99221f10fe1c99002ce7fa9acc /uv /usr/local/bin/uv
WORKDIR /app/python
COPY python/pyproject.toml python/uv.lock ./
RUN uv sync --locked --no-dev --no-install-project
COPY python/src/ ./src/
RUN uv sync --locked --no-dev --no-editable
WORKDIR /app
COPY src/guide/ ./src/guide/
COPY sources/ ./sources/
COPY deploy/agent.Dockerfile ./agent.Dockerfile
RUN find python/src src/guide sources -type f -not -name '*.pyc' -print > /tmp/release-inputs \
    && printf '%s\n' python/pyproject.toml python/uv.lock agent.Dockerfile >> /tmp/release-inputs \
    && LC_ALL=C sort /tmp/release-inputs | xargs sha256sum | sha256sum | cut -d' ' -f1 > RELEASE

FROM base
WORKDIR /app
COPY --from=build /app/python/.venv /app/python/.venv
COPY --from=build /app/src/guide ./src/guide
COPY --from=build /app/sources ./sources
COPY --from=build /app/RELEASE .
ENV PATH="/app/python/.venv/bin:$PATH" VERITAS_DATA_ROOT=/app \
    VERITAS_REVISION_FILE=/app/RELEASE VERITAS_MODEL_PROVIDER=workers-ai \
    OPENAI_AGENTS_DISABLE_TRACING=1 OPENAI_AGENTS_DONT_LOG_MODEL_DATA=1
USER 65532:65532
CMD ["uvicorn", "veritas_agent.server:app", "--host", "127.0.0.1", "--port", "8795", "--no-access-log"]
