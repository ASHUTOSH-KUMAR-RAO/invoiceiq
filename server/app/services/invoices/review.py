"""Shared invoice logic: model <-> validation data, vendor matching, duplicates, re-validation."""

import uuid
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import and_, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import utcnow
from app.models import (
    Document,
    Invoice,
    InvoiceLineItem,
    InvoiceStatus,
    Severity,
    ValidationIssue,
    Vendor,
)
from app.services.invoices import gst
from app.services.invoices.validation import (
    Data,
    Duplicates,
    Issue,
    Line,
    needs_review,
    validate,
)

D2, D3, D4 = Decimal("0.01"), Decimal("0.001"), Decimal("0.0001")
MONEY_FIELDS = ("subtotal", "cgst", "sgst", "igst", "cess", "discount", "round_off", "total")


def today_ist() -> date:
    return (utcnow() + timedelta(hours=5, minutes=30)).date()


def as_text(v: object) -> str | None:
    """Stable string form of a field value, for correction history and comparisons."""
    if v is None or v == "":
        return None
    if isinstance(v, Decimal):
        return f"{v:.2f}"
    if isinstance(v, date | datetime):
        return v.isoformat()[:10]
    return str(v)


def to_data(inv: Invoice) -> Data:
    return Data(
        vendor_name=inv.vendor_name,
        vendor_gstin=inv.vendor_gstin,
        buyer_gstin=inv.buyer_gstin,
        invoice_number=inv.invoice_number,
        invoice_date=inv.invoice_date,
        due_date=inv.due_date,
        place_of_supply=inv.place_of_supply,
        subtotal=inv.subtotal,
        cgst=inv.cgst,
        sgst=inv.sgst,
        igst=inv.igst,
        cess=inv.cess,
        discount=inv.discount,
        round_off=inv.round_off,
        total=inv.total,
        lines=tuple(
            Line(li.description, li.quantity, li.unit_price, li.tax_rate, li.amount)
            for li in inv.line_items
        ),
    )


def snapshot(inv: Invoice) -> dict[str, Any]:
    """Values as strings (JSON-safe): what the AI said, kept for accuracy measurement."""
    names = (
        "vendor_name",
        "vendor_gstin",
        "vendor_address",
        "buyer_name",
        "buyer_gstin",
        "invoice_number",
        "invoice_date",
        "due_date",
        "currency",
        "place_of_supply",
        *MONEY_FIELDS,
    )
    snap: dict[str, Any] = {n: as_text(getattr(inv, n)) for n in names}
    snap["line_items"] = line_items_text(inv.line_items)
    return snap


def line_items_text(items: list[InvoiceLineItem]) -> str:
    return "\n".join(
        " | ".join(
            as_text(v) or ""
            for v in (
                li.description,
                li.hsn_sac,
                li.quantity,
                li.unit,
                li.unit_price,
                li.tax_rate,
                li.amount,
            )
        )
        for li in items
    )


async def ensure_vendor(
    session: AsyncSession, org_id: uuid.UUID, name: str | None, gstin: str | None
) -> uuid.UUID | None:
    """Match a vendor by GSTIN (or by name when there is none), creating it when new."""
    g = gst.normalize(gstin)
    has_gstin = bool(gst.GSTIN_RE.match(g))
    if not has_gstin and not (name and name.strip()):
        return None
    cond = (
        Vendor.gstin == g
        if has_gstin
        else and_(Vendor.gstin.is_(None), func.lower(Vendor.name) == (name or "").strip().lower())
    )
    found = (
        (await session.execute(select(Vendor).where(Vendor.organization_id == org_id, cond)))
        .scalars()
        .first()
    )
    if found:
        return found.merged_into_id or found.id  # a merged vendor redirects to its survivor
    vendor = Vendor(
        organization_id=org_id, name=(name or g)[:200].strip(), gstin=g if has_gstin else None
    )
    try:
        async with session.begin_nested():
            session.add(vendor)
        return vendor.id
    except IntegrityError:  # a concurrent extraction created it first
        again = (
            await session.execute(
                select(Vendor.id).where(Vendor.organization_id == org_id, Vendor.gstin == g)
            )
        ).scalar_one_or_none()
        return again


async def find_duplicates(session: AsyncSession, inv: Invoice) -> Duplicates:
    if not inv.invoice_number and not inv.total:
        return Duplicates()
    gstin = gst.normalize(inv.vendor_gstin)
    same_vendor = (
        Invoice.vendor_gstin == gstin
        if gstin
        else and_(
            Invoice.vendor_gstin.is_(None),
            func.lower(Invoice.vendor_name) == (inv.vendor_name or "").lower(),
        )
    )
    base = (
        select(Invoice.id)
        .join(Document, Document.id == Invoice.id)
        .where(
            Invoice.organization_id == inv.organization_id,
            Invoice.id != inv.id,
            Document.deleted_at.is_(None),
            Invoice.status != InvoiceStatus.FAILED,
            Invoice.status != InvoiceStatus.EXTRACTING,
            same_vendor,
        )
        .order_by(Invoice.created_at)
        .limit(1)
    )
    number = None
    if inv.invoice_number and (gstin or inv.vendor_name):
        number = (
            await session.execute(
                base.where(
                    func.upper(func.trim(Invoice.invoice_number))
                    == inv.invoice_number.strip().upper()
                )
            )
        ).scalar_one_or_none()
    twin = None
    if not number and inv.total is not None and inv.invoice_date is not None:
        twin = (
            await session.execute(
                base.where(Invoice.total == inv.total, Invoice.invoice_date == inv.invoice_date)
            )
        ).scalar_one_or_none()
    return Duplicates(str(number) if number else None, str(twin) if twin else None)


def confidences(inv: Invoice) -> dict[str, float]:
    return {k: float(m["confidence"]) for k, m in inv.field_meta.items() if "confidence" in m}


def status_from_issues(inv: Invoice) -> InvoiceStatus:
    open_review = needs_review(
        [(Issue(i.code, i.severity.value, i.message), i.resolved) for i in inv.issues]
    )
    return InvoiceStatus.NEEDS_REVIEW if open_review else InvoiceStatus.READY_FOR_APPROVAL


async def revalidate(session: AsyncSession, inv: Invoice, low_confidence: float) -> None:
    """Recompute issues and status. Resolutions the user already made carry over to issues that
    are still present (same code + field)."""
    found: list[Issue] = validate(
        to_data(inv),
        today=today_ist(),
        confidence=confidences(inv),
        duplicates=await find_duplicates(session, inv),
        low_confidence=low_confidence,
    )
    old = {(i.code, i.field): i for i in inv.issues}
    kept: list[ValidationIssue] = []
    for it in found:
        row = old.pop((it.code, it.field), None)  # popped: two issues never share one row
        if row is None:
            row = ValidationIssue(invoice_id=inv.id, code=it.code, field=it.field, resolved=False)
        row.severity = Severity(it.severity)
        row.message = it.message
        row.related_invoice_id = uuid.UUID(it.related) if it.related else None
        kept.append(row)
    inv.issues = kept
    inv.status = status_from_issues(inv)
    inv.stage = None
    inv.error_message = None
