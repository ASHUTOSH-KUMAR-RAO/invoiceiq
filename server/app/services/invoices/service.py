import asyncio
import base64
import binascii
import uuid
from datetime import date, timedelta
from decimal import Decimal
from typing import Any, Literal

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
    User,
    ValidationIssue,
    Vendor,
)
from app.schemas.invoice import (
    _NO_DUE,
    InvoiceDetailOut,
    InvoiceOut,
    InvoicePatch,
    PageInfo,
)
from app.services import audit, tx
from app.services.documents.service import _decode_cursor, _encode_cursor
from app.services.invoices import flow
from app.services.invoices.extract import announce, publish, run_extraction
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
    today_ist,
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
def filtered(
    stmt: Any,
    org_id: uuid.UUID,
    *,
    status: InvoiceStatus | None = None,
    vendor_id: uuid.UUID | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    min_amount: Decimal | None = None,
    max_amount: Decimal | None = None,
    q: str | None = None,
    due: Literal["overdue", "soon"] | None = None,
) -> Any:
    """The invoice-list filters, shared by the list and the exports so both see the same rows."""
    stmt = stmt.join(Document, Document.id == Invoice.id).where(
        Invoice.organization_id == org_id, Document.deleted_at.is_(None)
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
    if due:
        today = today_ist()
        stmt = stmt.where(Invoice.status.not_in(_NO_DUE), Invoice.due_date.is_not(None))
        stmt = stmt.where(
            Invoice.due_date < today
            if due == "overdue"
            else Invoice.due_date.between(
                today, today + timedelta(days=get_settings().due_soon_days)
            )
        )
    return stmt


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
    due: Literal["overdue", "soon"] | None = None,
    sort: Literal["created", "due"] = "created",
) -> tuple[list[Invoice], str | None]:
    limit = max(1, min(limit, PAGE_SIZE_MAX))
    stmt = filtered(
        select(Invoice),
        org_id,
        status=status,
        vendor_id=vendor_id,
        date_from=date_from,
        date_to=date_to,
        min_amount=min_amount,
        max_amount=max_amount,
        q=q,
        due=due,
    )
    if sort == "due":
        return await _page_by_due(session, stmt, limit, cursor)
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


async def _page_by_due(
    session: AsyncSession, stmt: Any, limit: int, cursor: str | None
) -> tuple[list[Invoice], str | None]:
    """Soonest due first, invoices without a due date last; ties broken by id."""
    if cursor:
        try:
            raw = base64.urlsafe_b64decode(cursor.encode()).decode()
            when, _, ident_s = raw.partition("|")
            ident = uuid.UUID(ident_s)
            last = None if when == "~" else date.fromisoformat(when)
        except (ValueError, binascii.Error, UnicodeDecodeError):
            raise AppError("Invalid cursor.", status_code=400, code="bad_cursor") from None
        if last is None:
            stmt = stmt.where(Invoice.due_date.is_(None), Invoice.id > ident)
        else:
            stmt = stmt.where(
                or_(
                    Invoice.due_date > last,
                    Invoice.due_date.is_(None),
                    and_(Invoice.due_date == last, Invoice.id > ident),
                )
            )
    rows = list(
        (
            await session.execute(
                stmt.order_by(Invoice.due_date.asc().nulls_last(), Invoice.id).limit(limit + 1)
            )
        )
        .scalars()
        .unique()
    )
    more = len(rows) > limit
    rows = rows[:limit]
    if not (more and rows):
        return rows, None
    tail = rows[-1]
    token = f"{tail.due_date.isoformat() if tail.due_date else '~'}|{tail.id}"
    return rows, base64.urlsafe_b64encode(token.encode()).decode()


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
            .where(Vendor.organization_id == org_id, Vendor.merged_into_id.is_(None))
            .order_by(func.lower(Vendor.name))
            .limit(500)
        )
    ).scalars()
    return [{"id": str(v.id), "name": v.name, "gstin": v.gstin} for v in rows]


def _new_value(name: str, v: Any) -> Any:
    if name in MONEY_FIELDS:
        return money(v)
    if name == "currency" and v:
        return str(v).upper()
    return v


async def patch(
    session: AsyncSession, ctx: AuthContext, inv: Invoice, body: InvoicePatch
) -> Invoice:
    flow.require_editable(inv)
    was_rejected = inv.status == InvoiceStatus.REJECTED
    sent = body.model_fields_set
    snap = inv.ai_snapshot or {}
    meta = dict(inv.field_meta)
    corrections: list[FieldCorrection] = []
    changes_before: dict[str, Any] = {}
    changes_after: dict[str, Any] = {}

    def record(name: str, ai: str | None, new: str | None, old: str | None) -> None:
        changes_before[name], changes_after[name] = old, new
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
            record(name, snap.get(name), as_text(value), before)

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
            record("line_items", snap.get("line_items"), after, before)

    inv.field_meta = meta
    if {"vendor_name", "vendor_gstin"} & sent:
        inv.vendor_id = await ensure_vendor(
            session, inv.organization_id, inv.vendor_name, inv.vendor_gstin
        )
    if corrections:
        session.add_all(corrections)
        inv.reviewed_by = inv.reviewed_at = None  # an edited invoice needs a fresh review
    await revalidate(session, inv, get_settings().low_confidence)
    if was_rejected:  # fixes after a rejection go back through review
        inv.reviewed_by = inv.reviewed_at = None
        flow.log_event(
            session, inv, ctx.user, "reopen", InvoiceStatus.NEEDS_REVIEW, "Edited after rejection."
        )
    if changes_after:
        audit.record(
            session,
            org_id=inv.organization_id,
            actor=ctx.user,
            action="invoice.edited",
            entity_type="invoice",
            entity_id=inv.id,
            label=flow.label(inv),
            before=changes_before,
            after=changes_after,
        )
    await tx.commit(session)
    await announce(session, inv)
    return inv


async def re_extract(
    session: AsyncSession, org_id: uuid.UUID, doc_id: uuid.UUID, actor: User | None = None
) -> Invoice:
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
    else:
        flow.require_editable(inv)
    before = inv.status.value if inv.status else None
    inv.status, inv.stage, inv.error_message = InvoiceStatus.EXTRACTING, "Extracting fields", None
    audit.record(
        session,
        org_id=org_id,
        actor=actor,
        action="invoice.re_extracted",
        entity_type="invoice",
        entity_id=doc_id,
        label=doc.original_filename,
        before={"status": before},
        after={"status": InvoiceStatus.EXTRACTING.value},
    )
    await session.commit()
    await session.refresh(inv)
    publish(inv)
    spawn(doc_id, force=True)
    return inv


async def mark_reviewed(session: AsyncSession, ctx: AuthContext, inv: Invoice) -> Invoice:
    if inv.status == InvoiceStatus.FAILED:
        raise AppError("Extract the fields first.", status_code=409, code="not_extracted")
    if inv.status not in (InvoiceStatus.NEEDS_REVIEW, InvoiceStatus.READY_FOR_APPROVAL):
        flow.require_editable(inv)
        raise AppError(
            f"This invoice is {flow.LABEL[inv.status]}.", status_code=409, code="invalid_transition"
        )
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
    inv.reviewed_by, inv.reviewed_at = ctx.user.id, utcnow()
    flow.log_event(session, inv, ctx.user, "review", InvoiceStatus.READY_FOR_APPROVAL)
    await tx.commit(session)
    await announce(session, inv)
    return inv


async def resolve_issue(
    session: AsyncSession, ctx: AuthContext, inv: Invoice, issue_id: uuid.UUID, note: str
) -> Invoice:
    flow.require_editable(inv)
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
    if inv.status in (InvoiceStatus.NEEDS_REVIEW, InvoiceStatus.READY_FOR_APPROVAL):
        inv.status = status_from_issues(inv)
    audit.record(
        session,
        org_id=inv.organization_id,
        actor=ctx.user,
        action="invoice.warning_resolved",
        entity_type="invoice",
        entity_id=inv.id,
        label=flow.label(inv),
        after={"issue": issue.message, "note": note},
    )
    await session.commit()
    await session.refresh(inv)
    publish(inv)
    return inv
