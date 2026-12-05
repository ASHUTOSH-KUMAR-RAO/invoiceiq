import logging
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from slowapi.errors import RateLimitExceeded
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.schemas.response import envelope

log = logging.getLogger("app.errors")


class AppError(Exception):
    def __init__(
        self, message: str, *, status_code: int = 400, code: str = "app_error", details: Any = None
    ) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.code = code
        self.details = details


def _json(status: int, message: str, code: str, details: Any = None) -> JSONResponse:
    return JSONResponse(
        status_code=status,
        content=envelope(False, message, error={"code": code, "details": details}),
    )


async def _app_error(_: Request, exc: AppError) -> JSONResponse:
    return _json(exc.status_code, exc.message, exc.code, exc.details)


async def _http_error(_: Request, exc: StarletteHTTPException) -> JSONResponse:
    code = "not_found" if exc.status_code == 404 else "http_error"
    return _json(exc.status_code, str(exc.detail), code)


async def _validation_error(_: Request, exc: RequestValidationError) -> JSONResponse:
    details = [
        {"field": ".".join(str(p) for p in e["loc"] if p != "body"), "message": e["msg"]}
        for e in exc.errors()
    ]
    return _json(422, "Some fields are invalid.", "validation_error", details)


async def _rate_limited(_: Request, exc: RateLimitExceeded) -> JSONResponse:
    return _json(429, "Too many requests. Please slow down and retry shortly.", "rate_limited")


async def _unexpected(request: Request, exc: Exception) -> JSONResponse:
    log.exception("unhandled error", extra={"path": request.url.path})
    return _json(500, "Something went wrong on our side.", "internal_error")


def register_exception_handlers(app: FastAPI) -> None:
    app.add_exception_handler(AppError, _app_error)  # type: ignore[arg-type]
    app.add_exception_handler(StarletteHTTPException, _http_error)  # type: ignore[arg-type]
    app.add_exception_handler(RequestValidationError, _validation_error)  # type: ignore[arg-type]
    app.add_exception_handler(RateLimitExceeded, _rate_limited)  # type: ignore[arg-type]
    app.add_exception_handler(Exception, _unexpected)
