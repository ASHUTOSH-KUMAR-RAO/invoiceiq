import uuid
from datetime import timedelta

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.demo import DEMO_ADMIN_EMAIL, DEMO_ORG_SLUG
from app.core.errors import AppError
from app.core.security import (
    DUMMY_HASH,
    create_access_token,
    hash_password,
    hash_token,
    needs_rehash,
    new_opaque_token,
    utcnow,
    verify_password,
)
from app.models import Membership, Organization, RefreshToken, Role, User
from app.schemas.auth import ActiveOrgOut, MembershipOut, MeOut, OrgOut, SessionOut, UserOut
from app.services.slug import unique_slug

INVALID_CREDENTIALS = AppError(
    "Incorrect email or password.", status_code=401, code="invalid_credentials"
)


async def build_me(session: AsyncSession, user: User, active_org_id: uuid.UUID) -> MeOut:
    rows = (
        await session.execute(
            select(Membership, Organization)
            .join(Organization, Organization.id == Membership.organization_id)
            .where(Membership.user_id == user.id)
            .order_by(Membership.created_at)
        )
    ).all()
    memberships = [
        MembershipOut(organization=OrgOut.model_validate(o), role=m.role) for m, o in rows
    ]
    active = next((m for m in memberships if m.organization.id == active_org_id), None)
    if active is None:
        raise AppError(
            "You are not a member of this workspace.", status_code=403, code="not_a_member"
        )
    return MeOut(
        user=UserOut.model_validate(user),
        memberships=memberships,
        active_organization=ActiveOrgOut(**active.organization.model_dump(), role=active.role),
    )


async def start_session(
    session: AsyncSession, user: User, org_id: uuid.UUID
) -> tuple[SessionOut, str]:
    """Creates a refresh token row and an access token. Returns (payload, raw refresh token)."""
    raw = new_opaque_token()
    session.add(
        RefreshToken(
            user_id=user.id,
            organization_id=org_id,
            token_hash=hash_token(raw),
            expires_at=utcnow() + timedelta(days=get_settings().refresh_token_days),
        )
    )
    me = await build_me(session, user, org_id)
    await session.commit()
    access, ttl = create_access_token(user.id, org_id)
    return SessionOut(access_token=access, expires_in=ttl, me=me), raw


async def register(
    session: AsyncSession, *, name: str, email: str, organization_name: str, password: str
) -> tuple[SessionOut, str]:
    if await session.scalar(select(User.id).where(User.email == email)):
        raise AppError(
            "An account with this email already exists.", status_code=409, code="email_taken"
        )
    user = User(name=name, email=email, password_hash=await hash_password(password))
    org = Organization(name=organization_name, slug=await unique_slug(session, organization_name))
    session.add_all([user, org])
    try:
        await session.flush()
    except IntegrityError:
        await session.rollback()
        raise AppError(
            "An account with this email already exists.", status_code=409, code="email_taken"
        ) from None
    session.add(Membership(user_id=user.id, organization_id=org.id, role=Role.ADMIN))
    await session.flush()
    return await start_session(session, user, org.id)


DEMO_UNAVAILABLE = AppError(
    "The demo isn't set up on this server yet. You can still create an account.",
    status_code=404,
    code="demo_unavailable",
)


async def demo_login(session: AsyncSession) -> tuple[SessionOut, str]:
    """Signs in as the demo admin with no password, so none ever ships to the browser. It only
    works when DEMO_LOGIN_ENABLED is on and the seeded demo workspace exists, and it can only
    ever become that one account in that one workspace."""
    if not get_settings().demo_login_enabled:
        raise DEMO_UNAVAILABLE
    user = await session.scalar(select(User).where(User.email == DEMO_ADMIN_EMAIL))
    org_id = (
        await session.scalar(
            select(Organization.id)
            .join(Membership, Membership.organization_id == Organization.id)
            .where(Membership.user_id == user.id, Organization.slug == DEMO_ORG_SLUG)
        )
        if user
        else None
    )
    if user is None or org_id is None:
        raise DEMO_UNAVAILABLE
    return await start_session(session, user, org_id)


async def first_org_id(session: AsyncSession, user_id: uuid.UUID) -> uuid.UUID | None:
    return await session.scalar(
        select(Membership.organization_id)
        .where(Membership.user_id == user_id)
        .order_by(Membership.created_at)
        .limit(1)
    )


async def login(session: AsyncSession, *, email: str, password: str) -> tuple[SessionOut, str]:
    user = await session.scalar(select(User).where(User.email == email))
    # Always run one argon2 verification so response time doesn't reveal whether the email exists.
    ok = await verify_password(user.password_hash if user else DUMMY_HASH, password)
    if user is None or not ok:
        raise INVALID_CREDENTIALS
    if needs_rehash(user.password_hash):
        user.password_hash = await hash_password(password)
    org_id = await first_org_id(session, user.id)
    if org_id is None:
        raise AppError("This account has no workspace.", status_code=403, code="no_workspace")
    return await start_session(session, user, org_id)


async def revoke_all_sessions(session: AsyncSession, user_id: uuid.UUID) -> None:
    await session.execute(
        update(RefreshToken)
        .where(RefreshToken.user_id == user_id, RefreshToken.revoked_at.is_(None))
        .values(revoked_at=utcnow())
    )


async def refresh(session: AsyncSession, raw_token: str | None) -> tuple[SessionOut, str]:
    expired = AppError(
        "Your session has expired. Please sign in again.", status_code=401, code="session_expired"
    )
    if not raw_token:
        raise expired
    row = await session.scalar(
        select(RefreshToken).where(RefreshToken.token_hash == hash_token(raw_token))
    )
    if row is None:
        raise expired
    # Atomic single-use claim: only one request can flip revoked_at from NULL.
    claimed = await session.scalar(
        update(RefreshToken)
        .where(RefreshToken.id == row.id, RefreshToken.revoked_at.is_(None))
        .values(revoked_at=utcnow())
        .returning(RefreshToken.id)
    )
    if claimed is None:
        # A used token came back: assume theft and end every session of this user.
        await revoke_all_sessions(session, row.user_id)
        await session.commit()
        raise AppError(
            "Your session was ended for security. Please sign in again.",
            status_code=401,
            code="token_reuse",
        )
    if row.expires_at <= utcnow():
        await session.commit()
        raise expired
    user = await session.get(User, row.user_id)
    if user is None:
        raise expired
    # Keep the active workspace unless the user was removed from it.
    still_member = await session.scalar(
        select(Membership.id).where(
            Membership.user_id == user.id, Membership.organization_id == row.organization_id
        )
    )
    org_id = row.organization_id if still_member else await first_org_id(session, user.id)
    if org_id is None:
        await session.commit()
        raise expired
    return await start_session(session, user, org_id)


async def logout(session: AsyncSession, raw_token: str | None) -> None:
    if not raw_token:
        return
    await session.execute(
        update(RefreshToken)
        .where(RefreshToken.token_hash == hash_token(raw_token), RefreshToken.revoked_at.is_(None))
        .values(revoked_at=utcnow())
    )
    await session.commit()
