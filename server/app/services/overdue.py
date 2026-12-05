"""The daily overdue check. Safe to run on every server instance: the first one to claim today's
date in `scheduled_jobs` does the work, in the same transaction, so it happens exactly once."""

import logging

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.models import (
    Document,
    Invoice,
    InvoiceStatus,
    Membership,
    Notification,
    Role,
    ScheduledJob,
    User,
)
from app.schemas.invoice import _NO_DUE
from app.services import notifications, tx
from app.services.invoices import flow
from app.services.invoices.review import today_ist

log = logging.getLogger("app.overdue")
JOB = "overdue_check"


async def run_daily(maker: async_sessionmaker[AsyncSession]) -> int:
    """Returns how many notifications were created (0 if another run already did today's)."""
    today = today_ist()
    async with maker() as s:
        claimed = await s.scalar(
            insert(ScheduledJob)
            .values(name=JOB, last_run_date=today)
            .on_conflict_do_update(
                index_elements=[ScheduledJob.name],
                set_={"last_run_date": today},
                where=ScheduledJob.last_run_date < today,
            )
            .returning(ScheduledJob.name)
        )
        if claimed is None:  # already done today (or being done: we waited on its row lock)
            await s.rollback()
            return 0
        invoices = (
            (
                await s.execute(
                    select(Invoice)
                    .join(Document, Document.id == Invoice.id)
                    .where(
                        Invoice.status.not_in(_NO_DUE),
                        Invoice.due_date < today,
                        Document.deleted_at.is_(None),
                    )
                )
            )
            .scalars()
            .unique()
            .all()
        )
        count = 0
        for inv in invoices:
            admins = list(
                await s.scalars(
                    select(User)
                    .join(Membership, Membership.user_id == User.id)
                    .where(
                        Membership.organization_id == inv.organization_id,
                        Membership.role == Role.ADMIN,
                    )
                )
            )
            people = {u.id: u for u in admins}
            for uid in (inv.submitted_by, inv.document.uploaded_by):
                if uid and uid not in people and (u := await s.get(User, uid)):
                    people[uid] = u
            days = (today - (inv.due_date or today)).days
            key = f"overdue:{inv.id}:{today.isoformat()}"
            told = set(
                await s.scalars(select(Notification.user_id).where(Notification.dedupe_key == key))
            )
            made = notifications.notify(
                s,
                org_id=inv.organization_id,
                recipients=[u for u in people.values() if u.id not in told],
                actor=None,
                kind="OVERDUE",
                title=f"{flow.label(inv)} is overdue",
                body=f"{flow.inr(inv.total)} was due {days} day{'s' if days != 1 else ''} ago"
                f" ({flow.LABEL[InvoiceStatus(inv.status)]}).",
                invoice_id=inv.id,
                dedupe_key=key,
            )
            count += len(made)
        await tx.commit(s)
    log.info("overdue check done", extra={"notified": count})
    return count
