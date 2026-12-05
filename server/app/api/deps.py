import uuid
from collections.abc import Callable, Coroutine
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlsplit

from fastapi import Depends, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import AppError
from app.core.security import decode_access_token
from app.db.session import get_session
from app.models import Membership, Organization, Role, User

REFRESH_COOKIE = "invoiceiq_rt"


@dataclass(frozen=True)
class AuthContext:
    user: User
    org: Organization
    role: Role


def _bearer(request: Request) -> str | None:
    scheme, _, token = request.headers.get("authorization", "").partition(" ")
    return token.strip() if scheme.lower() == "bearer" and token.strip() else None


async def _load_context(session: AsyncSession, token: str) -> AuthContext:
    claims = decode_access_token(token)
    row = (
        await session.execute(
            select(User, Organization, Membership.role)
            .join(Membership, Membership.user_id == User.id)
            .join(Organization, Organization.id == Membership.organization_id)
            .where(User.id == claims.user_id, Organization.id == claims.org_id)
        )
    ).first()
    if row is None:  # user deleted or removed from this workspace: client should refresh
        raise AppError(
            "Your session is invalid or has expired.", status_code=401, code="invalid_token"
        )
    return AuthContext(user=row[0], org=row[1], role=row[2])


async def get_context(
    request: Request, session: AsyncSession = Depends(get_session)
) -> AuthContext:
    token = _bearer(request)
    if token is None:
        raise AppError("Sign in to continue.", status_code=401, code="not_authenticated")
    return await _load_context(session, token)


async def get_optional_user(
    request: Request, session: AsyncSession = Depends(get_session)
) -> User | None:
    token = _bearer(request)
    if token is None:
        return None
    try:
        return (await _load_context(session, token)).user
    except AppError:
        return None


async def get_current_org(ctx: AuthContext = Depends(get_context)) -> Organization:
    return ctx.org


def require_role(*roles: Role | str) -> Callable[..., Coroutine[Any, Any, AuthContext]]:
    allowed = {Role(r) for r in roles}

    async def dependency(ctx: AuthContext = Depends(get_context)) -> AuthContext:
        if ctx.role not in allowed:
            raise AppError(
                "You don't have permission to do this.", status_code=403, code="forbidden"
            )
        return ctx

    return dependency


def require_trusted_origin(request: Request) -> None:
    """CSRF defence for cookie endpoints: the request must come from our own frontend."""
    origin = request.headers.get("origin")
    if origin is None and (referer := request.headers.get("referer")):
        parts = urlsplit(referer)
        origin = f"{parts.scheme}://{parts.netloc}"
    if origin is None or origin.rstrip("/") not in get_settings().client_url:
        raise AppError("Request origin is not allowed.", status_code=403, code="bad_origin")


def uuid_or_404(value: str) -> uuid.UUID:
    try:
        return uuid.UUID(value)
    except ValueError:
        raise AppError("Not found.", status_code=404, code="not_found") from None
