from slowapi import Limiter
from slowapi.util import get_remote_address

from app.core.config import get_settings

_s = get_settings()
limiter = Limiter(
    key_func=get_remote_address, default_limits=[_s.rate_limit], enabled=_s.rate_limit_enabled
)

# Stricter budgets for credential and invitation endpoints (per client IP).
LOGIN_LIMIT = "10/minute"
REGISTER_LIMIT = "5/minute"
INVITE_LIMIT = "10/minute"
REFRESH_LIMIT = "60/minute"
