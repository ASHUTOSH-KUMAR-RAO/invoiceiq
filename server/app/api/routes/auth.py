from typing import Any

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import REFRESH_COOKIE, AuthContext, get_context, require_trusted_origin
from app.core.config import get_settings
from app.core.limiter import LOGIN_LIMIT, REFRESH_LIMIT, REGISTER_LIMIT, limiter
from app.db.session import get_session
from app.schemas.auth import LoginIn, RegisterIn, SessionOut
from app.schemas.response import envelope
from app.services import auth as service

router = APIRouter(prefix="/auth", tags=["auth"])
COOKIE_PATH = "/api/auth"


def set_refresh_cookie(response: Response, raw: str) -> None:
    s = get_settings()
    response.set_cookie(
        REFRESH_COOKIE,
        raw,
        max_age=s.refresh_token_days * 86400,
        path=COOKIE_PATH,
        httponly=True,
        secure=s.cookie_secure,
        samesite="lax",
    )


def _session_response(
    response: Response, result: tuple[SessionOut, str], message: str
) -> dict[str, Any]:
    payload, raw = result
    set_refresh_cookie(response, raw)
    return envelope(True, message, payload.model_dump(mode="json"))


@router.post("/register", status_code=201)
@limiter.limit(REGISTER_LIMIT)
async def register(
    request: Request,
    response: Response,
    body: RegisterIn,
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    result = await service.register(
        session,
        name=body.name,
        email=body.email,
        organization_name=body.organization_name,
        password=body.password,
    )
    return _session_response(response, result, "Account created.")


@router.post("/login")
@limiter.limit(LOGIN_LIMIT)
async def login(
    request: Request,
    response: Response,
    body: LoginIn,
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    result = await service.login(session, email=body.email, password=body.password)
    return _session_response(response, result, "Signed in.")


@router.post("/demo-login")
@limiter.limit(LOGIN_LIMIT)
async def demo_login(
    request: Request, response: Response, session: AsyncSession = Depends(get_session)
) -> dict[str, Any]:
    return _session_response(response, await service.demo_login(session), "Signed in to the demo.")


@router.post("/refresh", dependencies=[Depends(require_trusted_origin)])
@limiter.limit(REFRESH_LIMIT)
async def refresh(
    request: Request, response: Response, session: AsyncSession = Depends(get_session)
) -> dict[str, Any]:
    try:
        result = await service.refresh(session, request.cookies.get(REFRESH_COOKIE))
    except Exception:
        response.delete_cookie(REFRESH_COOKIE, path=COOKIE_PATH)
        raise
    return _session_response(response, result, "Session refreshed.")


@router.post("/logout", dependencies=[Depends(require_trusted_origin)])
@limiter.limit(REFRESH_LIMIT)
async def logout(
    request: Request, response: Response, session: AsyncSession = Depends(get_session)
) -> dict[str, Any]:
    await service.logout(session, request.cookies.get(REFRESH_COOKIE))
    response.delete_cookie(REFRESH_COOKIE, path=COOKIE_PATH)
    return envelope(True, "Signed out.")


@router.get("/me")
async def me(
    ctx: AuthContext = Depends(get_context), session: AsyncSession = Depends(get_session)
) -> dict[str, Any]:
    data = await service.build_me(session, ctx.user, ctx.org.id)
    return envelope(True, "ok", data.model_dump(mode="json"))
