"""Notifications, audit log, approval rules and the caller's own notification preference."""

import uuid
from datetime import date
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import AuthContext, get_context, require_role, uuid_or_404
from app.db.session import get_session
from app.models import Role
from app.schemas.notification import NotificationOut
from app.schemas.response import envelope
from app.schemas.workflow import RulesIn
from app.services import audit_read, email, notifications
from app.services.invoices import rules_config

router = APIRouter(tags=["workspace"])
Session = Annotated[AsyncSession, Depends(get_session)]
Ctx = Annotated[AuthContext, Depends(get_context)]
Admin = Annotated[AuthContext, Depends(require_role(Role.ADMIN))]


# ── notifications ──
@router.get("/notifications")
async def list_notifications(
    session: Session,
    ctx: Ctx,
    limit: int = Query(20, ge=1, le=50),
    cursor: str | None = None,
) -> dict[str, Any]:
    rows, unread = await notifications.list_for(
        session, ctx.org.id, ctx.user.id, limit=limit + 1, before=cursor
    )
    more = len(rows) > limit
    rows = rows[:limit]
    nxt = None
    if more and rows:
        from app.services.documents.service import _encode_cursor

        nxt = _encode_cursor(rows[-1].created_at, rows[-1].id)
    return envelope(
        True,
        "ok",
        {
            "items": [NotificationOut.of(n).model_dump(mode="json") for n in rows],
            "unread": unread,
            "next_cursor": nxt,
        },
    )


@router.post("/notifications/read-all")
async def read_all(session: Session, ctx: Ctx) -> dict[str, Any]:
    await notifications.mark_read(session, ctx.org.id, ctx.user.id, None)
    return envelope(True, "All caught up.")


@router.post("/notifications/{notification_id}/read")
async def read_one(notification_id: str, session: Session, ctx: Ctx) -> dict[str, Any]:
    await notifications.mark_read(session, ctx.org.id, ctx.user.id, uuid_or_404(notification_id))
    return envelope(True, "Marked as read.")


class PrefsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    email_enabled: bool


def _prefs(ctx: AuthContext) -> dict[str, Any]:
    return {"email_enabled": ctx.user.email_notifications, "email_available": email.enabled()}


@router.get("/me/notification-settings")
async def get_prefs(ctx: Ctx) -> dict[str, Any]:
    return envelope(True, "ok", _prefs(ctx))


@router.patch("/me/notification-settings")
async def set_prefs(body: PrefsIn, session: Session, ctx: Ctx) -> dict[str, Any]:
    ctx.user.email_notifications = body.email_enabled
    await session.commit()
    return envelope(True, "Saved.", _prefs(ctx))


# ── approval rules ──
@router.get("/settings/approval-rules")
async def get_rules(session: Session, ctx: Ctx) -> dict[str, Any]:
    tiers, default = await rules_config.load(session, ctx.org.id)
    return envelope(True, "ok", {"tiers": rules_config.as_json(tiers), "is_default": default})


@router.put("/settings/approval-rules")
async def put_rules(body: RulesIn, session: Session, ctx: Admin) -> dict[str, Any]:
    tiers = [rules_config.Tier(t.max_amount, t.approvals, t.require_admin) for t in body.tiers]
    saved = await rules_config.save(session, ctx.org.id, ctx.user, tiers)
    return envelope(
        True, "Approval rules saved.", {"tiers": rules_config.as_json(saved), "is_default": False}
    )


# ── audit log (read-only: there is deliberately no way to change it through the API) ──
@router.get("/audit-log")
async def audit_log(
    session: Session,
    ctx: Admin,
    entity_type: str | None = Query(None, max_length=20),
    entity_id: uuid.UUID | None = None,
    actor_id: uuid.UUID | None = None,
    action: str | None = Query(None, max_length=60),
    date_from: date | None = None,
    date_to: date | None = None,
    limit: int = Query(30, ge=1, le=100),
    cursor: str | None = None,
) -> dict[str, Any]:
    rows, nxt = await audit_read.search(
        session,
        ctx.org.id,
        entity_type=entity_type,
        entity_id=entity_id,
        actor_id=actor_id,
        action=action,
        date_from=date_from,
        date_to=date_to,
        limit=limit,
        cursor=cursor,
    )
    items = [
        {
            "id": str(r.id),
            "created_at": r.created_at.isoformat(),
            "actor_id": str(r.actor_id) if r.actor_id else None,
            "actor_name": r.actor_name,
            "action": r.action,
            "entity_type": r.entity_type,
            "entity_id": str(r.entity_id) if r.entity_id else None,
            "entity_label": r.entity_label,
            "changes": r.changes,
            "ip": r.ip,
            "user_agent": r.user_agent,
        }
        for r in rows
    ]
    return envelope(True, "ok", {"items": items, "next_cursor": nxt})
