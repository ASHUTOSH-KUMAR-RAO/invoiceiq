import uuid
from datetime import timedelta

from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import AppError
from app.core.security import hash_token, new_opaque_token, utcnow
from app.models import Invitation, Membership, Organization, Role, User
from app.schemas.auth import MemberOut
from app.services import audit

LAST_ADMIN = AppError("A workspace needs at least one admin.", status_code=409, code="last_admin")
NOT_FOUND_MEMBER = AppError("Member not found.", status_code=404, code="member_not_found")


async def list_members(session: AsyncSession, org_id: uuid.UUID) -> list[MemberOut]:
    rows = (
        await session.execute(
            select(Membership, User)
            .join(User, User.id == Membership.user_id)
            .where(Membership.organization_id == org_id)
            .order_by(Membership.created_at)
        )
    ).all()
    return [
        MemberOut(user_id=u.id, name=u.name, email=u.email, role=m.role, joined_at=m.created_at)
        for m, u in rows
    ]


async def member_count(session: AsyncSession, org_id: uuid.UUID) -> int:
    return (
        await session.scalar(
            select(func.count()).select_from(Membership).where(Membership.organization_id == org_id)
        )
    ) or 0


async def rename_org(
    session: AsyncSession, org: Organization, name: str, actor: User
) -> Organization:
    old = org.name
    org.name = name
    audit.record(
        session,
        org_id=org.id,
        actor=actor,
        action="organization.renamed",
        entity_type="organization",
        entity_id=org.id,
        label=name,
        before={"name": old},
        after={"name": name},
    )
    await session.commit()
    return org


async def _locked_membership(
    session: AsyncSession, org_id: uuid.UUID, user_id: uuid.UUID
) -> tuple[Membership, int]:
    """Load the target membership and lock the org's admin rows (no racing the last admin)."""
    admins = (
        await session.scalars(
            select(Membership)
            .where(Membership.organization_id == org_id, Membership.role == Role.ADMIN)
            .with_for_update()
        )
    ).all()
    target = next((m for m in admins if m.user_id == user_id), None) or await session.scalar(
        select(Membership).where(
            Membership.organization_id == org_id, Membership.user_id == user_id
        )
    )
    if target is None:
        raise NOT_FOUND_MEMBER
    return target, len(admins)


async def change_role(
    session: AsyncSession, org_id: uuid.UUID, user_id: uuid.UUID, role: Role, actor: User
) -> None:
    target, admins = await _locked_membership(session, org_id, user_id)
    if target.role == Role.ADMIN and role != Role.ADMIN and admins <= 1:
        raise LAST_ADMIN
    member = await session.get(User, user_id)
    audit.record(
        session,
        org_id=org_id,
        actor=actor,
        action="member.role_changed",
        entity_type="member",
        entity_id=user_id,
        label=member.name if member else None,
        before={"role": target.role.value},
        after={"role": role.value},
    )
    target.role = role
    await session.commit()


async def remove_member(
    session: AsyncSession, org_id: uuid.UUID, user_id: uuid.UUID, actor: User
) -> None:
    target, admins = await _locked_membership(session, org_id, user_id)
    if target.role == Role.ADMIN and admins <= 1:
        raise LAST_ADMIN
    member = await session.get(User, user_id)
    audit.record(
        session,
        org_id=org_id,
        actor=actor,
        action="member.removed",
        entity_type="member",
        entity_id=user_id,
        label=member.name if member else None,
        before={"role": target.role.value},
        after={"role": None},
    )
    await session.delete(target)
    await session.commit()


async def create_invitation(
    session: AsyncSession, org_id: uuid.UUID, invited_by: User, email: str, role: Role
) -> tuple[Invitation, str]:
    already = await session.scalar(
        select(Membership.id)
        .join(User, User.id == Membership.user_id)
        .where(Membership.organization_id == org_id, User.email == email)
    )
    if already:
        raise AppError("This person is already a member.", status_code=409, code="already_member")
    # One live invitation per email: a new invite replaces the older pending one.
    await session.execute(
        delete(Invitation).where(
            Invitation.organization_id == org_id,
            Invitation.email == email,
            Invitation.accepted_at.is_(None),
        )
    )
    raw = new_opaque_token()
    inv = Invitation(
        organization_id=org_id,
        email=email,
        role=role,
        token_hash=hash_token(raw),
        invited_by=invited_by.id,
        expires_at=utcnow() + timedelta(days=get_settings().invitation_days),
    )
    session.add(inv)
    await session.flush()
    audit.record(
        session,
        org_id=org_id,
        actor=invited_by,
        action="member.invited",
        entity_type="member",
        entity_id=inv.id,
        label=email,
        before={"role": None},
        after={"role": role.value},
    )
    await session.commit()
    await session.refresh(inv)
    return inv, raw


async def list_pending_invitations(session: AsyncSession, org_id: uuid.UUID) -> list[Invitation]:
    rows = await session.scalars(
        select(Invitation)
        .where(
            Invitation.organization_id == org_id,
            Invitation.accepted_at.is_(None),
            Invitation.expires_at > utcnow(),
        )
        .order_by(Invitation.created_at.desc())
    )
    return list(rows)


async def revoke_invitation(
    session: AsyncSession, org_id: uuid.UUID, invitation_id: uuid.UUID, actor: User
) -> None:
    result = await session.execute(
        delete(Invitation).where(
            Invitation.id == invitation_id,
            Invitation.organization_id == org_id,
            Invitation.accepted_at.is_(None),
        )
    )
    if result.rowcount == 0:  # type: ignore[attr-defined]
        raise AppError("Invitation not found.", status_code=404, code="invitation_not_found")
    audit.record(
        session,
        org_id=org_id,
        actor=actor,
        action="member.invitation_revoked",
        entity_type="member",
        entity_id=invitation_id,
        after={},
    )
    await session.commit()


INVALID_INVITE = AppError(
    "This invitation is invalid, expired or already used.",
    status_code=400,
    code="invitation_invalid",
)


async def get_valid_invitation(session: AsyncSession, token: str) -> Invitation:
    inv = await session.scalar(select(Invitation).where(Invitation.token_hash == hash_token(token)))
    if inv is None or inv.accepted_at is not None or inv.expires_at <= utcnow():
        raise INVALID_INVITE
    return inv


async def claim_invitation(session: AsyncSession, inv: Invitation) -> None:
    """Atomically mark the invitation used; a concurrent accept loses with the same error."""
    claimed = await session.scalar(
        update(Invitation)
        .where(Invitation.id == inv.id, Invitation.accepted_at.is_(None))
        .values(accepted_at=utcnow())
        .returning(Invitation.id)
    )
    if claimed is None:
        raise INVALID_INVITE
