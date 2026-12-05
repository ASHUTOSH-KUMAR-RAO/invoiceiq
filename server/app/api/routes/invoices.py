import uuid
from datetime import date
from decimal import Decimal
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import AuthContext, get_context, require_role, uuid_or_404
from app.db.session import get_session
from app.models import InvoiceStatus, Role
from app.schemas.comment import CommentIn
from app.schemas.invoice import InvoiceOut, InvoicePageOut, InvoicePatch, ResolveIn
from app.schemas.response import envelope
from app.schemas.workflow import BulkApproveIn, NoteIn, PayIn, ReasonIn
from app.services import comments
from app.services.invoices import approvals, service

router = APIRouter(prefix="/invoices", tags=["invoices"])
Session = Annotated[AsyncSession, Depends(get_session)]
Ctx = Annotated[AuthContext, Depends(get_context)]
Editor = Annotated[AuthContext, Depends(require_role(Role.ADMIN, Role.APPROVER, Role.UPLOADER))]
Reviewer = Annotated[AuthContext, Depends(require_role(Role.ADMIN, Role.APPROVER))]


async def _detail(session: AsyncSession, ctx: AuthContext, inv_id: str) -> dict[str, Any]:
    inv = await service.get_invoice(session, ctx.org.id, uuid_or_404(inv_id))
    return await approvals.full_detail(session, ctx, inv)


@router.get("")
async def list_(
    session: Session,
    ctx: Ctx,
    limit: int = Query(20, ge=1, le=service.PAGE_SIZE_MAX),
    cursor: str | None = None,
    status: InvoiceStatus | None = None,
    vendor_id: uuid.UUID | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    min_amount: Decimal | None = Query(None, ge=0),
    max_amount: Decimal | None = Query(None, ge=0),
    q: str | None = Query(None, max_length=100),
    due: Literal["overdue", "soon"] | None = None,
    sort: Literal["created", "due"] = "created",
) -> dict[str, Any]:
    rows, nxt = await service.list_invoices(
        session,
        ctx.org.id,
        limit=limit,
        cursor=cursor,
        status=status,
        vendor_id=vendor_id,
        date_from=date_from,
        date_to=date_to,
        min_amount=min_amount,
        max_amount=max_amount,
        q=q,
        due=due,
        sort=sort,
    )
    out = InvoicePageOut(items=[InvoiceOut.of(i) for i in rows], next_cursor=nxt)
    return envelope(True, "ok", out.model_dump(mode="json"))


@router.get("/summary")
async def summary(session: Session, ctx: Ctx) -> dict[str, Any]:
    return envelope(True, "ok", {"counts": await service.counts(session, ctx.org.id)})


@router.get("/vendors")
async def vendors(session: Session, ctx: Ctx) -> dict[str, Any]:
    return envelope(True, "ok", {"items": await service.vendors(session, ctx.org.id)})


@router.get("/inbox")
async def inbox(session: Session, ctx: Ctx) -> dict[str, Any]:
    rows = await approvals.inbox(session, ctx)
    return envelope(True, "ok", {"items": [InvoiceOut.of(i).model_dump(mode="json") for i in rows]})


@router.post("/bulk-approve")
async def bulk_approve(body: BulkApproveIn, session: Session, ctx: Reviewer) -> dict[str, Any]:
    results = await approvals.bulk_approve(session, ctx, body.ids, body.note)
    ok = sum(bool(r["ok"]) for r in results)
    return envelope(True, f"Approved {ok} of {len(results)}.", {"results": results})


@router.get("/{inv_id}")
async def get(inv_id: str, session: Session, ctx: Ctx) -> dict[str, Any]:
    return envelope(True, "ok", await _detail(session, ctx, inv_id))


@router.patch("/{inv_id}")
async def patch(inv_id: str, body: InvoicePatch, session: Session, ctx: Editor) -> dict[str, Any]:
    inv = await service.get_invoice(session, ctx.org.id, uuid_or_404(inv_id))
    await service.patch(session, ctx, inv, body)
    return envelope(True, "Saved.", await _detail(session, ctx, inv_id))


@router.post("/{inv_id}/re-extract", status_code=202)
async def re_extract(inv_id: str, session: Session, ctx: Editor) -> dict[str, Any]:
    inv = await service.re_extract(session, ctx.org.id, uuid_or_404(inv_id), ctx.user)
    return envelope(True, "Extracting again.", InvoiceOut.of(inv).model_dump(mode="json"))


@router.post("/{inv_id}/mark-reviewed")
async def mark_reviewed(inv_id: str, session: Session, ctx: Reviewer) -> dict[str, Any]:
    inv = await service.get_invoice(session, ctx.org.id, uuid_or_404(inv_id))
    await service.mark_reviewed(session, ctx, inv)
    return envelope(True, "Marked as reviewed.", await _detail(session, ctx, inv_id))


@router.post("/{inv_id}/issues/{issue_id}/resolve")
async def resolve(
    inv_id: str, issue_id: str, body: ResolveIn, session: Session, ctx: Reviewer
) -> dict[str, Any]:
    inv = await service.get_invoice(session, ctx.org.id, uuid_or_404(inv_id))
    await service.resolve_issue(session, ctx, inv, uuid_or_404(issue_id), body.note)
    return envelope(True, "Resolved.", await _detail(session, ctx, inv_id))


# ───────────────────────── workflow ─────────────────────────
@router.post("/{inv_id}/submit")
async def submit(
    inv_id: str, session: Session, ctx: Editor, body: NoteIn | None = None
) -> dict[str, Any]:
    await approvals.submit(session, ctx, uuid_or_404(inv_id), body.note if body else None)
    return envelope(True, "Submitted for approval.", await _detail(session, ctx, inv_id))


@router.post("/{inv_id}/approve")
async def approve(
    inv_id: str, session: Session, ctx: Ctx, body: NoteIn | None = None
) -> dict[str, Any]:
    await approvals.approve(session, ctx, uuid_or_404(inv_id), body.note if body else None)
    return envelope(True, "Approved.", await _detail(session, ctx, inv_id))


@router.post("/{inv_id}/reject")
async def reject(inv_id: str, body: ReasonIn, session: Session, ctx: Ctx) -> dict[str, Any]:
    await approvals.reject(session, ctx, uuid_or_404(inv_id), body.reason)
    return envelope(True, "Rejected.", await _detail(session, ctx, inv_id))


@router.post("/{inv_id}/hold")
async def hold(inv_id: str, body: ReasonIn, session: Session, ctx: Ctx) -> dict[str, Any]:
    await approvals.hold(session, ctx, uuid_or_404(inv_id), body.reason)
    return envelope(True, "Put on hold.", await _detail(session, ctx, inv_id))


@router.post("/{inv_id}/release")
async def release(
    inv_id: str, session: Session, ctx: Ctx, body: NoteIn | None = None
) -> dict[str, Any]:
    await approvals.release(session, ctx, uuid_or_404(inv_id), body.note if body else None)
    return envelope(True, "Released from hold.", await _detail(session, ctx, inv_id))


@router.post("/{inv_id}/reopen")
async def reopen(
    inv_id: str, session: Session, ctx: Editor, body: NoteIn | None = None
) -> dict[str, Any]:
    await approvals.reopen(session, ctx, uuid_or_404(inv_id), body.note if body else None)
    return envelope(True, "Reopened for review.", await _detail(session, ctx, inv_id))


@router.post("/{inv_id}/pay")
async def pay(inv_id: str, body: PayIn, session: Session, ctx: Ctx) -> dict[str, Any]:
    await approvals.pay(
        session, ctx, uuid_or_404(inv_id), body.payment_date, body.method, body.reference
    )
    return envelope(True, "Marked as paid.", await _detail(session, ctx, inv_id))


# ───────────────────────── comments ─────────────────────────
@router.get("/{inv_id}/comments")
async def list_comments(inv_id: str, session: Session, ctx: Ctx) -> dict[str, Any]:
    inv = await service.get_invoice(session, ctx.org.id, uuid_or_404(inv_id))
    rows = await comments.list_for(session, ctx, inv)
    return envelope(True, "ok", {"items": [r.model_dump(mode="json") for r in rows]})


@router.post("/{inv_id}/comments", status_code=201)
async def add_comment(inv_id: str, body: CommentIn, session: Session, ctx: Ctx) -> dict[str, Any]:
    inv = await service.get_invoice(session, ctx.org.id, uuid_or_404(inv_id))
    await comments.add(session, ctx, inv, body.body, body.mentions)
    rows = await comments.list_for(session, ctx, inv)
    return envelope(True, "Comment added.", {"items": [r.model_dump(mode="json") for r in rows]})


@router.patch("/{inv_id}/comments/{comment_id}")
async def edit_comment(
    inv_id: str, comment_id: str, body: CommentIn, session: Session, ctx: Ctx
) -> dict[str, Any]:
    inv = await service.get_invoice(session, ctx.org.id, uuid_or_404(inv_id))
    await comments.edit(session, ctx, inv, uuid_or_404(comment_id), body.body, body.mentions)
    rows = await comments.list_for(session, ctx, inv)
    return envelope(True, "Comment updated.", {"items": [r.model_dump(mode="json") for r in rows]})


@router.delete("/{inv_id}/comments/{comment_id}")
async def delete_comment(
    inv_id: str, comment_id: str, session: Session, ctx: Ctx
) -> dict[str, Any]:
    inv = await service.get_invoice(session, ctx.org.id, uuid_or_404(inv_id))
    await comments.delete(session, ctx, inv, uuid_or_404(comment_id))
    rows = await comments.list_for(session, ctx, inv)
    return envelope(True, "Comment deleted.", {"items": [r.model_dump(mode="json") for r in rows]})
