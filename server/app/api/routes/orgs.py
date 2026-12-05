from typing import Any

from fastapi import APIRouter, Depends, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import AuthContext, get_context, require_role, uuid_or_404
from app.core.config import get_settings
from app.core.limiter import INVITE_LIMIT, limiter
from app.db.session import get_session
from app.models import Role
from app.schemas.org import (
    InvitationCreatedOut,
    InvitationCreateIn,
    InvitationOut,
    OrgDetailOut,
    OrgUpdateIn,
    RoleUpdateIn,
)
from app.schemas.response import envelope
from app.services import orgs as service

router = APIRouter(prefix="/orgs/current", tags=["workspace"])
admin_only = require_role(Role.ADMIN)


async def _detail(session: AsyncSession, ctx: AuthContext) -> dict[str, Any]:
    org = ctx.org
    out = OrgDetailOut(
        id=org.id,
        name=org.name,
        slug=org.slug,
        created_at=org.created_at,
        role=ctx.role,
        member_count=await service.member_count(session, org.id),
    )
    return envelope(True, "ok", out.model_dump(mode="json"))


@router.get("")
async def current_org(
    ctx: AuthContext = Depends(get_context), session: AsyncSession = Depends(get_session)
) -> dict[str, Any]:
    return await _detail(session, ctx)


@router.patch("")
async def update_org(
    body: OrgUpdateIn,
    ctx: AuthContext = Depends(admin_only),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    await service.rename_org(session, ctx.org, body.name, ctx.user)
    return await _detail(session, ctx)


@router.get("/members")
async def members(
    ctx: AuthContext = Depends(get_context), session: AsyncSession = Depends(get_session)
) -> dict[str, Any]:
    rows = await service.list_members(session, ctx.org.id)
    return envelope(True, "ok", [r.model_dump(mode="json") for r in rows])


@router.patch("/members/{user_id}")
async def update_member(
    user_id: str,
    body: RoleUpdateIn,
    ctx: AuthContext = Depends(admin_only),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    await service.change_role(session, ctx.org.id, uuid_or_404(user_id), body.role, ctx.user)
    return envelope(True, "Role updated.")


@router.delete("/members/{user_id}")
async def delete_member(
    user_id: str,
    ctx: AuthContext = Depends(admin_only),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    await service.remove_member(session, ctx.org.id, uuid_or_404(user_id), ctx.user)
    return envelope(True, "Member removed.")


@router.post("/invitations", status_code=201)
@limiter.limit(INVITE_LIMIT)
async def create_invitation(
    request: Request,
    body: InvitationCreateIn,
    ctx: AuthContext = Depends(admin_only),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    inv, raw = await service.create_invitation(session, ctx.org.id, ctx.user, body.email, body.role)
    link = f"{get_settings().client_url[0]}/accept-invite?token={raw}"
    out = InvitationCreatedOut(invitation=InvitationOut.model_validate(inv), invite_link=link)
    return envelope(True, "Invitation created.", out.model_dump(mode="json"))


@router.get("/invitations")
async def list_invitations(
    ctx: AuthContext = Depends(admin_only), session: AsyncSession = Depends(get_session)
) -> dict[str, Any]:
    rows = await service.list_pending_invitations(session, ctx.org.id)
    return envelope(
        True, "ok", [InvitationOut.model_validate(r).model_dump(mode="json") for r in rows]
    )


@router.delete("/invitations/{invitation_id}")
async def revoke_invitation(
    invitation_id: str,
    ctx: AuthContext = Depends(admin_only),
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    await service.revoke_invitation(session, ctx.org.id, uuid_or_404(invitation_id), ctx.user)
    return envelope(True, "Invitation revoked.")
