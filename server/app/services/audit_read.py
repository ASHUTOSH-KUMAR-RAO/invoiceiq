import uuid
from datetime import date, datetime, timedelta

from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AuditLog
from app.services.documents.service import _decode_cursor, _encode_cursor


async def search(
    session: AsyncSession,
    org_id: uuid.UUID,
    *,
    entity_type: str | None,
    entity_id: uuid.UUID | None,
    actor_id: uuid.UUID | None,
    action: str | None,
    date_from: date | None,
    date_to: date | None,
    limit: int,
    cursor: str | None,
) -> tuple[list[AuditLog], str | None]:
    stmt = select(AuditLog).where(AuditLog.organization_id == org_id)
    if entity_type:
        stmt = stmt.where(AuditLog.entity_type == entity_type)
    if entity_id:
        stmt = stmt.where(AuditLog.entity_id == entity_id)
    if actor_id:
        stmt = stmt.where(AuditLog.actor_id == actor_id)
    if action:
        esc = action.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        stmt = stmt.where(AuditLog.action.like(f"{esc}%", escape="\\"))
    if date_from:
        stmt = stmt.where(
            AuditLog.created_at >= datetime.combine(date_from, datetime.min.time()).astimezone()
        )
    if date_to:
        stmt = stmt.where(
            AuditLog.created_at
            < datetime.combine(date_to + timedelta(days=1), datetime.min.time()).astimezone()
        )
    if cursor:
        ts, ident = _decode_cursor(cursor)
        stmt = stmt.where(
            or_(AuditLog.created_at < ts, and_(AuditLog.created_at == ts, AuditLog.id < ident))
        )
    rows = list(
        await session.scalars(
            stmt.order_by(AuditLog.created_at.desc(), AuditLog.id.desc()).limit(limit + 1)
        )
    )
    more = len(rows) > limit
    rows = rows[:limit]
    return rows, _encode_cursor(rows[-1].created_at, rows[-1].id) if more and rows else None
