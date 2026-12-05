import asyncio
import uuid
from datetime import date
from decimal import Decimal
from typing import Any

from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import AuthContext
from app.core.config import get_settings
from app.core.errors import AppError
from app.core.security import utcnow
from app.models import (
    Document,
    DocumentPage,
    DocumentStatus,
    FieldCorrection,
    Invoice,
    InvoiceLineItem,
    InvoiceStatus,
    Severity,
    ValidationIssue,
    Vendor,
)
from app.schemas.invoice import InvoiceDetailOut, InvoiceOut, InvoicePatch, PageInfo
from app.services.documents.service import _decode_cursor, _encode_cursor
from app.services.invoices.extract import publish, run_extraction
from app.services.invoices.parse import money
from app.services.invoices.review import (
    D3,
    D4,
    MONEY_FIELDS,
    as_text,
    ensure_vendor,
    line_items_text,
    revalidate,
    status_from_issues,
)

PAGE_SIZE_MAX = 50
HEADER_TEXT = (
    "vendor_name",
    "vendor_gstin",
    "vendor_address",
    "buyer_name",
    "buyer_gstin",
    "invoice_number",
    "place_of_supply",
    "currency",
)
HEADER_FIELDS = (*HEADER_TEXT, "invoice_date", "due_date", *MONEY_FIELDS)
_tasks: set[asyncio.Task[None]] = set()


def spawn(doc_id: uuid.UUID, *, force: bool) -> None:
    """Run extraction in the background; the set keeps a reference so it isn't garbage collected."""
    task = asyncio.create_task(run_extraction(doc_id, force=force))
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)


async def drain() -> None:
    """Wait for background extractions (tests)."""
    while _tasks:
        await asyncio.gather(*list(_tasks), return_exceptions=True)


async def get_invoice(session: AsyncSession, org_id: uuid.UUID, inv_id: uuid.UUID) -> Invoice:
    inv = (
        await session.execute(
            select(Invoice)
            .join(Document, Document.id == Invoice.id)
            .where(
                Invoice.id == inv_id,
                Invoice.organization_id == org_id,
                Document.deleted_at.is_(None),
            )
        )
    ).scalar_one_or_none()
    if inv is None:
        raise AppError("Invoice not found.", status_code=404, code="not_found")
    return inv


async def detail(session: AsyncSession, inv: Invoice) -> InvoiceDetailOut:
    from app.schemas.document import DocumentOut

    pages = (
        await session.execute(
            select(DocumentPage.page_number, DocumentPage.width, DocumentPage.height)
            .where(DocumentPage.document_id == inv.id)
            .order_by(DocumentPage.page_number)
        )
    ).all()
    base = InvoiceOut.of(inv).model_dump()
    extra = {
        k: getattr(inv, k)
        for k in (
            "vendor_address",
            "buyer_name",
            "buyer_gstin",
            "place_of_supply",
            "subtotal",
            "cgst",
            "sgst",
            "igst",
            "cess",
            "discount",
            "round_off",
            "model",
            "prompt_version",
            "reviewed_at",
            "reviewed_by",
            "field_meta",
        )
    }
    return InvoiceDetailOut(
        **base,
        **extra,
        line_items=inv.line_items,
        issues=sorted(inv.issues, key=lambda i: (list(Severity).index(i.severity), i.created_at)),
        pages=[PageInfo(page_number=p[0], width=p[1], height=p[2]) for p in pages],
        document=DocumentOut.of(inv.document),
    )


# ───────────────────────── list ─────────────────────────
async def list_invoices(
    session: AsyncSession,
    org_id: uuid.UUID,
    *,
    limit: int,
    cursor: str | None,
    status: InvoiceStatus | None,
    vendor_id: uuid.UUID | None,
    date_from: date | None,
    date_to: date | None,
    min_amount: Decimal | None,
    max_amount: Decimal | None,
    q: str | None,
) -> tuple[list[Invoice], str | None]:
    limit = max(1, min(limit, PAGE_SIZE_MAX))
    stmt = (
        select(Invoice)
        .join(Document, Document.id == Invoice.id)
        .where(Invoice.organization_id == org_id, Document.deleted_at.is_(None))
    )
    if status:
        stmt = stmt.where(Invoice.status == status)
    if vendor_id:
        stmt = stmt.where(Invoice.vendor_id == vendor_id)
    if date_from:
        stmt = stmt.where(Invoice.invoice_date >= date_from)
    if date_to:
        stmt = stmt.where(Invoice.invoice_date <= date_to)
    if min_amount is not None:
        stmt = stmt.where(Invoice.total >= min_amount)
    if max_amount is not None:
        stmt = stmt.where(Invoice.total <= max_amount)
    if q and q.strip():
        esc = q.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        like = f"%{esc}%"
        stmt = stmt.where(
            or_(
                Invoice.vendor_name.ilike(like, escape="\\"),
                Invoice.invoice_number.ilike(like, escape="\\"),
                Invoice.vendor_gstin.ilike(like, escape="\\"),
                Document.original_filename.ilike(like, escape="\\"),
            )
        )
    if cursor:
        ts, ident = _decode_cursor(cursor)
        stmt = stmt.where(
            or_(Invoice.created_at < ts, and_(Invoice.created_at == ts, Invoice.id < ident))
        )
    rows = list(
        (
            await session.execute(
                stmt.order_by(Invoice.created_at.desc(), Invoice.id.desc()).limit(limit + 1)
            )
        )
        .scalars()
        .unique()
    )
    more = len(rows) > limit
    rows = rows[:limit]
    return rows, _encode_cursor(rows[-1].created_at, rows[-1].id) if more and rows else None


async def counts(session: AsyncSession, org_id: uuid.UUID) -> dict[str, int]:
    rows = (
        await session.execute(
            select(Invoice.status, func.count())
            .join(Document, Document.id == Invoice.id)
            .where(Invoice.organization_id == org_id, Document.deleted_at.is_(None))
            .group_by(Invoice.status)
        )
    ).all()
    out = {s.value: 0 for s in InvoiceStatus}
    out.update({r[0].value: int(r[1]) for r in rows})
    return out


# ───────────────────────── edit ─────────────────────────
async def vendors(session: AsyncSession, org_id: uuid.UUID) -> list[dict[str, str | None]]:
    rows = (
        await session.execute(
            select(Vendor)
            .where(Vendor.organization_id == org_id)
            .order_by(func.lower(Vendor.name))
            .limit(500)
        )
    ).scalars()
    return [{"id": str(v.id), "name": v.name, "gstin": v.gstin} for v in rows]


def _busy(inv: Invoice) -> None:
    if inv.status == InvoiceStatus.EXTRACTING:
        raise AppError("Fields are still being extracted.", status_code=409, code="extracting")


def _new_value(name: str, v: Any) -> Any:
    if name in MONEY_FIELDS:
        return money(v)
    if name == "currency" and v:
        return str(v).upper()
    return v


async def patch(
    session: AsyncSession, ctx: AuthContext, inv: Invoice, body: InvoicePatch
) -> Invoice:
    _busy(inv)
    sent = body.model_fields_set
    snap = inv.ai_snapshot or {}
    meta = dict(inv.field_meta)
    corrections: list[FieldCorrection] = []

    def record(name: str, ai: str | None, new: str | None) -> None:
        corrections.append(
            FieldCorrection(
                invoice_id=inv.id,
                field=name,
                ai_value=ai,
                corrected_value=new,
                corrected_by=ctx.user.id,
            )
        )

    for name in sent & set(HEADER_FIELDS):
        value = _new_value(name, getattr(body, name))
        if name == "currency" and value is None:
            value = inv.currency
        before = as_text(getattr(inv, name))
        setattr(inv, name, value)
        prev = meta.get(name, {})
        meta[name] = {"page": None, "bbox": None, **prev, "confidence": 1.0, "source": "USER"}
        if as_text(value) != before:
            record(name, snap.get(name), as_text(value))

    if body.line_items is not None and "line_items" in sent:
        before = line_items_text(inv.line_items)
        inv.line_items = [
            InvoiceLineItem(
                position=i,
                description=li.description,
                hsn_sac=li.hsn_sac,
                unit=li.unit,
                quantity=li.quantity.quantize(D3) if li.quantity is not None else None,
                unit_price=li.unit_price.quantize(D4) if li.unit_price is not None else None,
                tax_rate=li.tax_rate,
                amount=money(li.amount),
            )
            for i, li in enumerate(body.line_items)
        ]
        after = line_items_text(inv.line_items)
        if after != before:
            record("line_items", snap.get("line_items"), after)

    inv.field_meta = meta
    if {"vendor_name", "vendor_gstin"} & sent:
        inv.vendor_id = await ensure_vendor(
            session, inv.organization_id, inv.vendor_name, inv.vendor_gstin
        )
    if corrections:
        session.add_all(corrections)
        inv.reviewed_by = inv.reviewed_at = None  # an edited invoice needs a fresh review
    await revalidate(session, inv, get_settings().low_confidence)
    await session.commit()
    await session.refresh(inv)
    publish(inv)
    return inv


async def re_extract(session: AsyncSession, org_id: uuid.UUID, doc_id: uuid.UUID) -> Invoice:
    doc = (
        await session.execute(
            select(Document).where(
                Document.id == doc_id,
                Document.organization_id == org_id,
                Document.deleted_at.is_(None),
            )
        )
    ).scalar_one_or_none()
    if doc is None:
        raise AppError("Invoice not found.", status_code=404, code="not_found")
    if doc.status != DocumentStatus.OCR_DONE:
        raise AppError(
            "The document hasn't finished being read yet.", status_code=409, code="not_ready"
        )
    inv = await session.get(Invoice, doc_id)
    if inv is None:
        inv = Invoice(id=doc_id, organization_id=org_id)
        session.add(inv)
    elif inv.status == InvoiceStatus.EXTRACTING:
        raise AppError("Fields are already being extracted.", status_code=409, code="extracting")
    inv.status, inv.stage, inv.error_message = InvoiceStatus.EXTRACTING, "Extracting fields", None
    await session.commit()
    await session.refresh(inv)
    publish(inv)
    spawn(doc_id, force=True)
    return inv


async def mark_reviewed(session: AsyncSession, ctx: AuthContext, inv: Invoice) -> Invoice:
    _busy(inv)
    if inv.status == InvoiceStatus.FAILED:
        raise AppError("Extract the fields first.", status_code=409, code="not_extracted")
    if any(i.severity == Severity.ERROR and not i.resolved for i in inv.issues):
        raise AppError(
            "Fix the errors before marking this invoice as reviewed.",
            status_code=409,
            code="unresolved_errors",
        )
    for i in inv.issues:  # a human has now looked at every field
        if i.code == "LOW_CONFIDENCE" and not i.resolved:
            i.resolved, i.resolution_note, i.resolved_by = (
                True,
                "Confirmed during review.",
                ctx.user.id,
            )
    inv.status = InvoiceStatus.READY_FOR_APPROVAL
    inv.reviewed_by, inv.reviewed_at = ctx.user.id, utcnow()
    await session.commit()
    await session.refresh(inv)
    publish(inv)
    return inv


async def resolve_issue(
    session: AsyncSession, ctx: AuthContext, inv: Invoice, issue_id: uuid.UUID, note: str
) -> Invoice:
    issue: ValidationIssue | None = next((i for i in inv.issues if i.id == issue_id), None)
    if issue is None:
        raise AppError("Issue not found.", status_code=404, code="not_found")
    if issue.severity != Severity.WARNING:
        raise AppError(
            "Only warnings can be resolved. Fix errors by editing the invoice.",
            status_code=409,
            code="not_resolvable",
        )
    issue.resolved, issue.resolution_note, issue.resolved_by = True, note, ctx.user.id
    if inv.status != InvoiceStatus.EXTRACTING and inv.status != InvoiceStatus.FAILED:
        inv.status = status_from_issues(inv)
    await session.commit()
    await session.refresh(inv)
    publish(inv)
    return inv
