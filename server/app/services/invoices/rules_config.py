"""Per-organization approval policy: amount tiers, each with a number of approvals."""

import uuid
from dataclasses import dataclass
from decimal import Decimal

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import ApprovalRule, User
from app.services import audit
from app.services.tx import commit


@dataclass(frozen=True)
class Tier:
    max_amount: Decimal | None  # None: no ceiling
    approvals: int
    require_admin: bool


DEFAULT_TIERS = (Tier(Decimal(50000), 1, False), Tier(None, 2, True))


async def load(session: AsyncSession, org_id: uuid.UUID) -> tuple[list[Tier], bool]:
    """The organization's tiers, or the defaults (flagged) when it hasn't configured any."""
    rows = list(
        await session.scalars(
            select(ApprovalRule)
            .where(ApprovalRule.organization_id == org_id)
            .order_by(ApprovalRule.position)
        )
    )
    if not rows:
        return list(DEFAULT_TIERS), True
    return [Tier(r.max_amount, r.approvals, r.require_admin) for r in rows], False


def pick(tiers: list[Tier], total: Decimal) -> Tier:
    return next((t for t in tiers if t.max_amount is None or total <= t.max_amount), tiers[-1])


def as_json(tiers: list[Tier]) -> list[dict[str, object]]:
    return [
        {
            "max_amount": str(t.max_amount) if t.max_amount is not None else None,
            "approvals": t.approvals,
            "require_admin": t.require_admin,
        }
        for t in tiers
    ]


async def save(
    session: AsyncSession, org_id: uuid.UUID, actor: User, tiers: list[Tier]
) -> list[Tier]:
    before, _ = await load(session, org_id)
    await session.execute(delete(ApprovalRule).where(ApprovalRule.organization_id == org_id))
    session.add_all(
        ApprovalRule(
            organization_id=org_id,
            position=i,
            max_amount=t.max_amount,
            approvals=t.approvals,
            require_admin=t.require_admin,
        )
        for i, t in enumerate(tiers)
    )
    audit.record(
        session,
        org_id=org_id,
        actor=actor,
        action="settings.approval_rules_updated",
        entity_type="settings",
        entity_id=org_id,
        label="Approval rules",
        before={"tiers": as_json(before)},
        after={"tiers": as_json(tiers)},
    )
    await commit(session)
    return tiers
