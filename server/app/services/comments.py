import re
import uuid
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import AuthContext
from app.core.errors import AppError
from app.core.security import utcnow
from app.models import Comment, Invoice, Membership, User
from app.schemas.comment import CommentOut, MentionOut
from app.services import notifications, tx
from app.services.documents.events import hub
from app.services.invoices import flow

EDIT_WINDOW = timedelta(minutes=5)
MAX_MENTIONS = 20


def _ping(org_id: uuid.UUID, invoice_id: uuid.UUID) -> None:
    hub.publish(
        org_id,
        {"type": "comment", "comment": {"invoice_id": str(invoice_id)}},
    )


async def _members(
    session: AsyncSession, org_id: uuid.UUID, ids: list[uuid.UUID]
) -> dict[uuid.UUID, User]:
    if not ids:
        return {}
    rows = await session.scalars(
        select(User)
        .join(Membership, Membership.user_id == User.id)
        .where(Membership.organization_id == org_id, User.id.in_(ids))
    )
    return {u.id: u for u in rows}


async def _valid_mentions(
    session: AsyncSession, org_id: uuid.UUID, body: str, ids: list[uuid.UUID]
) -> dict[uuid.UUID, User]:
    """Only real members of this workspace whose name actually appears as @Name in the text."""
    people = await _members(session, org_id, list(dict.fromkeys(ids))[:MAX_MENTIONS])
    text, found = body.lower(), {}
    # Longest names first, and a matched span is used up, so "@Ann Lee" never also tags "Ann".
    for uid, user in sorted(people.items(), key=lambda kv: -len(kv[1].name)):
        if m := re.search(rf"@{re.escape(user.name.lower())}(?!\w)", text):
            found[uid] = user
            text = text[: m.start()] + " " * (m.end() - m.start()) + text[m.end() :]
    return found


async def list_for(session: AsyncSession, ctx: AuthContext, inv: Invoice) -> list[CommentOut]:
    rows = list(
        await session.scalars(
            select(Comment)
            .where(Comment.invoice_id == inv.id)
            .order_by(Comment.created_at, Comment.id)
        )
    )
    ids = [r.author_id for r in rows if r.author_id]
    for r in rows:
        ids += [uuid.UUID(m) for m in r.mention_ids]
    people = await _members(session, ctx.org.id, list(dict.fromkeys(ids)))
    now = utcnow()
    out: list[CommentOut] = []
    for r in rows:
        mine = r.author_id == ctx.user.id and r.deleted_at is None
        author = people.get(r.author_id) if r.author_id else None
        out.append(
            CommentOut(
                id=r.id,
                author_id=r.author_id,
                author_name=author.name if author else "Former member",
                body=None if r.deleted_at else r.body,
                mentions=[
                    MentionOut(user_id=u.id, name=u.name)
                    for m in r.mention_ids
                    if r.deleted_at is None and (u := people.get(uuid.UUID(m)))
                ],
                created_at=r.created_at,
                edited_at=r.edited_at,
                deleted=r.deleted_at is not None,
                can_edit=mine and now - r.created_at <= EDIT_WINDOW,
                can_delete=mine,
            )
        )
    return out


async def add(
    session: AsyncSession, ctx: AuthContext, inv: Invoice, body: str, mention_ids: list[uuid.UUID]
) -> None:
    mentioned = await _valid_mentions(session, ctx.org.id, body, mention_ids)
    session.add(
        Comment(
            organization_id=ctx.org.id,
            invoice_id=inv.id,
            author_id=ctx.user.id,
            body=body,
            mention_ids=[str(i) for i in mentioned],
        )
    )
    _notify_mentions(session, ctx, inv, body, list(mentioned.values()))
    tx.after_commit(session, lambda: _ping(ctx.org.id, inv.id))
    await tx.commit(session)


def _notify_mentions(
    session: AsyncSession, ctx: AuthContext, inv: Invoice, body: str, people: list[User]
) -> None:
    notifications.notify(
        session,
        org_id=ctx.org.id,
        recipients=people,
        actor=ctx.user,
        kind="MENTIONED",
        title=f"{ctx.user.name} mentioned you on {flow.label(inv)}",
        body=body,
        invoice_id=inv.id,
    )


async def _own(session: AsyncSession, ctx: AuthContext, inv: Invoice, cid: uuid.UUID) -> Comment:
    row = await session.scalar(
        select(Comment).where(
            Comment.id == cid, Comment.invoice_id == inv.id, Comment.organization_id == ctx.org.id
        )
    )
    if row is None or row.deleted_at is not None:
        raise AppError("Comment not found.", status_code=404, code="not_found")
    if row.author_id != ctx.user.id:
        raise AppError("You can only change your own comments.", status_code=403, code="forbidden")
    return row


async def edit(
    session: AsyncSession,
    ctx: AuthContext,
    inv: Invoice,
    cid: uuid.UUID,
    body: str,
    mention_ids: list[uuid.UUID],
) -> None:
    row = await _own(session, ctx, inv, cid)
    if utcnow() - row.created_at > EDIT_WINDOW:
        raise AppError(
            "Comments can only be edited for 5 minutes after posting.",
            status_code=409,
            code="edit_window_closed",
        )
    mentioned = await _valid_mentions(session, ctx.org.id, body, mention_ids)
    fresh = [u for i, u in mentioned.items() if str(i) not in row.mention_ids]
    row.body, row.mention_ids, row.edited_at = body, [str(i) for i in mentioned], utcnow()
    _notify_mentions(session, ctx, inv, body, fresh)  # only people not already told
    tx.after_commit(session, lambda: _ping(ctx.org.id, inv.id))
    await tx.commit(session)


async def delete(session: AsyncSession, ctx: AuthContext, inv: Invoice, cid: uuid.UUID) -> None:
    row = await _own(session, ctx, inv, cid)
    row.deleted_at = utcnow()
    tx.after_commit(session, lambda: _ping(ctx.org.id, inv.id))
    await tx.commit(session)
