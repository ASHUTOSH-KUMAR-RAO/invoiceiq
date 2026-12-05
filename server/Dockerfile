# syntax=docker/dockerfile:1
FROM python:3.12-slim AS base
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PATH="/app/.venv/bin:$PATH"
WORKDIR /app
# Tesseract + English and Hindi language data. --no-install-recommends keeps the layer small.
RUN apt-get update \
 && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-eng tesseract-ocr-hin \
 && rm -rf /var/lib/apt/lists/*

FROM base AS deps
COPY --from=ghcr.io/astral-sh/uv:0.13 /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project

# `docker build --target test` runs the whole suite (including the OCR tests) with Tesseract present.
FROM deps AS test
RUN uv sync --frozen --no-install-project
COPY . .
CMD ["pytest", "-q"]

FROM base AS runtime
COPY --from=deps /app/.venv /app/.venv
COPY alembic.ini ./
COPY alembic alembic
COPY app app
RUN useradd --system --create-home appuser && mkdir -p /app/storage && chown -R appuser /app/storage
USER appuser
# `exec` keeps uvicorn as PID 1 so Railway's SIGTERM triggers graceful shutdown.
CMD ["sh", "-c", "alembic upgrade head && exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --proxy-headers --forwarded-allow-ips='*'"]
