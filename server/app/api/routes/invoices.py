import uuid
from datetime import date
from decimal import Decimal
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import AuthContext, get_context, require_role, uuid_or_404
from app.db.session import get_session
from app.models import InvoiceStatus, Role
from app.schemas.invoice import InvoiceOut, InvoicePageOut, InvoicePatch, ResolveIn
from app.schemas.response import envelope
from app.services.invoices import service

router = APIRouter(prefix="/invoices", tags=["invoices"])
Session = Annotated[AsyncSession, Depends(get_session)]
Ctx = Annotated[AuthContext, Depends(get_context)]
Editor = Annotated[AuthContext, Depends(require_role(Role.ADMIN, Role.APPROVER, Role.UPLOADER))]
Reviewer = Annotated[AuthContext, Depends(require_role(Role.ADMIN, Role.APPROVER))]


async def _detail(session: AsyncSession, ctx: AuthContext, inv_id: str) -> dict[str, Any]:
    inv = await service.get_invoice(session, ctx.org.id, uuid_or_404(inv_id))
    return (await service.detail(session, inv)).model_dump(mode="json")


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
    )
    out = InvoicePageOut(items=[InvoiceOut.of(i) for i in rows], next_cursor=nxt)
    return envelope(True, "ok", out.model_dump(mode="json"))


@router.get("/summary")
async def summary(session: Session, ctx: Ctx) -> dict[str, Any]:
    return envelope(True, "ok", {"counts": await service.counts(session, ctx.org.id)})


@router.get("/vendors")
async def vendors(session: Session, ctx: Ctx) -> dict[str, Any]:
    return envelope(True, "ok", {"items": await service.vendors(session, ctx.org.id)})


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
    inv = await service.re_extract(session, ctx.org.id, uuid_or_404(inv_id))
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
