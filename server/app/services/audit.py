"""The audit trail: one append-only row per change, written in the same transaction as the change
itself, so there is never a change without its entry (or an entry for a change that rolled back)."""

import uuid
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.context import client_meta_var
from app.models import AuditLog, User


def diff(before: dict[str, Any], after: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Only the fields whose value actually changed."""
    return {
        k: {"before": before.get(k), "after": after.get(k)}
        for k in dict.fromkeys([*before, *after])
        if before.get(k) != after.get(k)
    }


def record(
    session: AsyncSession,
    *,
    org_id: uuid.UUID,
    actor: User | None,
    action: str,
    entity_type: str,
    entity_id: uuid.UUID | None,
    label: str | None = None,
    before: dict[str, Any] | None = None,
    after: dict[str, Any] | None = None,
) -> AuditLog:
    ip, agent = client_meta_var.get()
    row = AuditLog(
        id=uuid.uuid4(),
        organization_id=org_id,
        actor_id=actor.id if actor else None,
        actor_name=actor.name if actor else "System",
        action=action,
        entity_type=entity_type,
        entity_id=entity_id,
        entity_label=label[:200] if label else None,
        changes=diff(before or {}, after or {}),
        ip=ip[:64] if ip else None,
        user_agent=agent[:300] if agent else None,
    )
    session.add(row)
    return row
