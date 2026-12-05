from typing import Any

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_optional_user
from app.api.routes.auth import set_refresh_cookie
from app.core.limiter import INVITE_LIMIT, limiter
from app.db.session import get_session
from app.models import User
from app.schemas.org import InvitationAcceptIn, InvitationTokenIn
from app.schemas.response import envelope
from app.services import invitations as service

router = APIRouter(prefix="/invitations", tags=["invitations"])


@router.post("/preview")
@limiter.limit(INVITE_LIMIT)
async def preview(
    request: Request, body: InvitationTokenIn, session: AsyncSession = Depends(get_session)
) -> dict[str, Any]:
    out = await service.preview(session, body.token)
    return envelope(True, "ok", out.model_dump(mode="json"))


@router.post("/accept")
@limiter.limit(INVITE_LIMIT)
async def accept(
    request: Request,
    response: Response,
    body: InvitationAcceptIn,
    user: User | None = Depends(get_optional_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    payload, raw = await service.accept(
        session, token=body.token, current_user=user, name=body.name, password=body.password
    )
    set_refresh_cookie(response, raw)
    return envelope(True, "Invitation accepted.", payload.model_dump(mode="json"))
