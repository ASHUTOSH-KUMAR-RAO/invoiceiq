from slowapi import Limiter
from slowapi.util import get_remote_address
from starlette.requests import Request

from app.core.config import get_settings
from app.core.errors import AppError
from app.core.security import decode_access_token

_s = get_settings()
limiter = Limiter(
    key_func=get_remote_address, default_limits=[_s.rate_limit], enabled=_s.rate_limit_enabled
)

# Stricter budgets for credential and invitation endpoints (per client IP).
LOGIN_LIMIT = "10/minute"
REGISTER_LIMIT = "5/minute"
INVITE_LIMIT = "10/minute"
REFRESH_LIMIT = "60/minute"


def org_key(request: Request) -> str:
    """Rate-limit bucket per organization (from the access token); falls back to the client IP."""
    scheme, _, token = request.headers.get("authorization", "").partition(" ")
    if scheme.lower() == "bearer" and token:
        try:
            return f"org:{decode_access_token(token.strip()).org_id}"
        except AppError:
            pass
    return get_remote_address(request)
