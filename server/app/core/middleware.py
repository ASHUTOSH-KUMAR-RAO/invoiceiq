import logging
import time
import uuid

from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint
from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.types import ASGIApp, Receive, Scope, Send

from app.core.context import client_meta_var
from app.core.logging import request_id_var
from app.schemas.response import envelope

log = logging.getLogger("app.request")

SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
    "Cross-Origin-Opener-Policy": "same-origin",
}


class RequestContextMiddleware(BaseHTTPMiddleware):
    """Assigns a request ID, logs the request and adds security headers."""

    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        rid = request.headers.get("x-request-id") or uuid.uuid4().hex
        token = request_id_var.set(rid[:64])
        meta = client_meta_var.set(
            (request.client.host if request.client else None, request.headers.get("user-agent"))
        )
        start = time.perf_counter()
        try:
            response = await call_next(request)
        finally:
            request_id_var.reset(token)
            client_meta_var.reset(meta)
        response.headers["X-Request-ID"] = rid[:64]
        for k, v in SECURITY_HEADERS.items():
            response.headers.setdefault(k, v)
        log.info(
            "request",
            extra={
                "method": request.method,
                "path": request.url.path,
                "status": response.status_code,
                "ms": round((time.perf_counter() - start) * 1000, 1),
            },
        )
        return response


class UploadSizeLimitMiddleware:
    """Rejects oversized upload bodies by Content-Length before anything is parsed or spooled to
    disk (and before authentication), so a huge POST can't fill the server's temp storage."""

    def __init__(self, app: ASGIApp, path: str, max_bytes: int) -> None:
        self.app, self.path, self.max_bytes = app, path, max_bytes

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope["method"] == "POST" and scope["path"] == self.path:
            raw = dict(scope["headers"]).get(b"content-length")
            if raw is None or not raw.isdigit():
                return await self._reject(scope, receive, send, 411, "length_required")
            if int(raw) > self.max_bytes:
                return await self._reject(scope, receive, send, 413, "file_too_large")
        await self.app(scope, receive, send)

    async def _reject(
        self, scope: Scope, receive: Receive, send: Send, status: int, code: str
    ) -> None:
        message = (
            "That upload is too large." if status == 413 else "The upload must declare its size."
        )
        body = envelope(False, message, error={"code": code, "details": None})
        await JSONResponse(body, status_code=status, headers={"Connection": "close"})(
            scope, receive, send
        )
