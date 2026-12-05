import uuid
from collections.abc import Iterable
from typing import Any

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import AppError
from app.core.security import utcnow
from app.models import Notification, User
from app.schemas.notification import NotificationOut
from app.services import email
from app.services.documents.events import hub
from app.services.tx import after_commit

EMAIL_KINDS = {"ASSIGNED", "REJECTED", "MENTIONED"}


def notify(
    session: AsyncSession,
    *,
    org_id: uuid.UUID,
    recipients: Iterable[User],
    actor: User | None,
    kind: str,
    title: str,
    body: str = "",
    invoice_id: uuid.UUID | None = None,
    dedupe_key: str | None = None,
) -> list[Notification]:
    """Queue in-app notifications (and email, when configured and wanted) for after the commit.
    Nobody is notified about their own action."""
    made: list[Notification] = []
    seen: set[uuid.UUID] = set()
    for user in recipients:
        if (actor and user.id == actor.id) or user.id in seen:
            continue
        seen.add(user.id)
        n = Notification(
            id=uuid.uuid4(),
            organization_id=org_id,
            user_id=user.id,
            kind=kind,
            title=title[:200],
            body=body[:400],
            invoice_id=invoice_id,
            actor_id=actor.id if actor else None,
            dedupe_key=dedupe_key,
            created_at=utcnow(),
        )
        session.add(n)
        made.append(n)
        payload = NotificationOut.of(n).model_dump(mode="json")
        to, wants_email = user.email, user.email_notifications
        link = f"{get_settings().client_url[0]}/invoices/{invoice_id}" if invoice_id else None

        def fire(
            payload: dict[str, Any] = payload,
            uid: uuid.UUID = user.id,
            to: str = to,
            wants_email: bool = wants_email,
            link: str | None = link,
        ) -> None:
            hub.publish(org_id, {"type": "notification", "to": str(uid), "notification": payload})
            if kind in EMAIL_KINDS and wants_email and email.enabled():
                email.spawn(to, title, body or title, link)

        after_commit(session, fire)
    return made


async def list_for(
    session: AsyncSession, org_id: uuid.UUID, user_id: uuid.UUID, *, limit: int, before: str | None
) -> tuple[list[Notification], int]:
    stmt = select(Notification).where(
        Notification.organization_id == org_id, Notification.user_id == user_id
    )
    if before:
        from app.services.documents.service import _decode_cursor

        ts, ident = _decode_cursor(before)
        stmt = stmt.where(
            (Notification.created_at < ts)
            | ((Notification.created_at == ts) & (Notification.id < ident))
        )
    rows = list(
        await session.scalars(
            stmt.order_by(Notification.created_at.desc(), Notification.id.desc()).limit(limit)
        )
    )
    return rows, await unread_count(session, org_id, user_id)


async def unread_count(session: AsyncSession, org_id: uuid.UUID, user_id: uuid.UUID) -> int:
    return (
        await session.scalar(
            select(func.count())
            .select_from(Notification)
            .where(
                Notification.organization_id == org_id,
                Notification.user_id == user_id,
                Notification.read_at.is_(None),
            )
        )
    ) or 0


async def mark_read(
    session: AsyncSession, org_id: uuid.UUID, user_id: uuid.UUID, notification_id: uuid.UUID | None
) -> None:
    stmt = update(Notification).where(
        Notification.organization_id == org_id,
        Notification.user_id == user_id,
        Notification.read_at.is_(None),
    )
    if notification_id is not None:
        stmt = stmt.where(Notification.id == notification_id)
        exists = await session.scalar(
            select(Notification.id).where(
                Notification.id == notification_id,
                Notification.user_id == user_id,
                Notification.organization_id == org_id,
            )
        )
        if exists is None:
            raise AppError("Notification not found.", status_code=404, code="not_found")
    await session.execute(stmt.values(read_at=utcnow()))
    await session.commit()
