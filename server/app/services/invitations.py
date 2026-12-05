from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.core.security import hash_password
from app.models import Invitation, Membership, Organization, User
from app.schemas.auth import SessionOut
from app.schemas.org import InvitationPreviewOut
from app.services import audit, auth, orgs


async def preview(session: AsyncSession, token: str) -> InvitationPreviewOut:
    inv = await orgs.get_valid_invitation(session, token)
    org = await session.get(Organization, inv.organization_id)
    exists = await session.scalar(select(User.id).where(User.email == inv.email))
    if org is None:  # FK makes this unreachable; keeps types honest
        raise AppError("Invitation not found.", status_code=404, code="invitation_invalid")
    return InvitationPreviewOut(
        email=inv.email,
        organization_name=org.name,
        role=inv.role,
        account_exists=exists is not None,
    )


async def accept(
    session: AsyncSession,
    *,
    token: str,
    current_user: User | None,
    name: str | None,
    password: str | None,
) -> tuple[SessionOut, str]:
    inv: Invitation = await orgs.get_valid_invitation(session, token)
    invited_user = await session.scalar(select(User).where(User.email == inv.email))

    if current_user is not None:
        if invited_user is None or invited_user.id != current_user.id:
            raise AppError(
                "This invitation was sent to a different email address.",
                status_code=403,
                code="wrong_account",
            )
        user = current_user
    elif invited_user is not None:
        raise AppError(
            f"Sign in as {inv.email} to accept this invitation.",
            status_code=401,
            code="login_required",
        )
    else:
        if not name or not password:
            raise AppError(
                "Name and password are required to create your account.",
                status_code=422,
                code="account_details_required",
            )
        user = User(name=name, email=inv.email, password_hash=await hash_password(password))
        session.add(user)
        await session.flush()

    await orgs.claim_invitation(session, inv)
    already = await session.scalar(
        select(Membership.id).where(
            Membership.user_id == user.id, Membership.organization_id == inv.organization_id
        )
    )
    if not already:
        session.add(Membership(user_id=user.id, organization_id=inv.organization_id, role=inv.role))
        await session.flush()
        audit.record(
            session,
            org_id=inv.organization_id,
            actor=user,
            action="member.joined",
            entity_type="member",
            entity_id=user.id,
            label=user.name,
            before={"role": None},
            after={"role": inv.role.value},
        )
    return await auth.start_session(session, user, inv.organization_id)
