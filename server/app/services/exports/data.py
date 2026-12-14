"""What every export reads: invoice rows, line-item rows and a summary, all through the same
filters as the invoice list and with plain column selects (no per-row ORM objects)."""

import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass
from decimal import Decimal
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.models import Document, Invoice, InvoiceLineItem, InvoiceStatus
from app.schemas.exports import InvoiceFilters
from app.services.invoices import service

MAX_ROWS = 50_000
BATCH = 500
ZERO = Decimal("0.00")

INVOICE_COLUMNS: list[tuple[str, Any]] = [
    ("Invoice number", Invoice.invoice_number),
    ("Invoice date", Invoice.invoice_date),
    ("Due date", Invoice.due_date),
    ("Vendor", Invoice.vendor_name),
    ("Vendor GSTIN", Invoice.vendor_gstin),
    ("Buyer GSTIN", Invoice.buyer_gstin),
    ("Place of supply", Invoice.place_of_supply),
    ("Status", Invoice.status),
    ("Currency", Invoice.currency),
    ("Subtotal", Invoice.subtotal),
    ("Discount", Invoice.discount),
    ("CGST", Invoice.cgst),
    ("SGST", Invoice.sgst),
    ("IGST", Invoice.igst),
    ("Cess", Invoice.cess),
    ("Round off", Invoice.round_off),
    ("Total", Invoice.total),
    ("Paid on", Invoice.paid_on),
    ("Payment method", Invoice.payment_method),
    ("Payment reference", Invoice.payment_reference),
    ("File", Document.original_filename),
    ("Uploaded at", Invoice.created_at),
]
LINE_COLUMNS: list[tuple[str, Any]] = [
    ("Invoice number", Invoice.invoice_number),
    ("Vendor", Invoice.vendor_name),
    ("Line", InvoiceLineItem.position),
    ("Description", InvoiceLineItem.description),
    ("HSN/SAC", InvoiceLineItem.hsn_sac),
    ("Quantity", InvoiceLineItem.quantity),
    ("Unit", InvoiceLineItem.unit),
    ("Unit price", InvoiceLineItem.unit_price),
    ("Tax rate %", InvoiceLineItem.tax_rate),
    ("Amount", InvoiceLineItem.amount),
]
MONEY_HEADERS = {
    "Subtotal",
    "Discount",
    "CGST",
    "SGST",
    "IGST",
    "Cess",
    "Round off",
    "Total",
    "Unit price",
    "Amount",
}


@dataclass(frozen=True)
class Summary:
    count: int
    total: Decimal
    cgst: Decimal
    sgst: Decimal
    igst: Decimal
    cess: Decimal
    by_status: list[tuple[str, int, Decimal]]


def _stmt(
    org: uuid.UUID,
    f: InvoiceFilters,
    cols: list[tuple[str, Any]],
    *,
    lines: bool = False,
    only: tuple[InvoiceStatus, ...] | None = None,
) -> Any:
    stmt = select(*(c for _, c in cols)).select_from(Invoice)
    if lines:
        stmt = stmt.join(InvoiceLineItem, InvoiceLineItem.invoice_id == Invoice.id)
    stmt = service.filtered(stmt, org, **f.query())
    if only:
        stmt = stmt.where(Invoice.status.in_(only))
    order = (Invoice.invoice_date.asc().nulls_last(), Invoice.created_at, Invoice.id)
    return stmt.order_by(*order, *((InvoiceLineItem.position,) if lines else ()))


async def count(
    s: AsyncSession,
    org: uuid.UUID,
    f: InvoiceFilters,
    only: tuple[InvoiceStatus, ...] | None = None,
) -> int:
    n = (
        await s.scalar(
            select(func.count()).select_from(
                _stmt(org, f, INVOICE_COLUMNS[:1], only=only).subquery()
            )
        )
    ) or 0
    if n > MAX_ROWS:
        raise AppError(
            f"That is {n:,} invoices; exports are limited to {MAX_ROWS:,}. Narrow the filters.",
            status_code=422,
            code="export_too_large",
        )
    return int(n)


async def stream_rows(
    s: AsyncSession,
    org: uuid.UUID,
    f: InvoiceFilters,
    *,
    lines: bool = False,
    only: tuple[InvoiceStatus, ...] | None = None,
) -> AsyncIterator[tuple[Any, ...]]:
    cols = LINE_COLUMNS if lines else INVOICE_COLUMNS
    result = await s.stream(
        _stmt(org, f, cols, lines=lines, only=only).execution_options(yield_per=BATCH)
    )
    async for row in result:
        yield tuple(row)


def _q(v: Any) -> Decimal:
    return Decimal(v).quantize(ZERO)


async def summary(s: AsyncSession, org: uuid.UUID, f: InvoiceFilters) -> Summary:
    rows = (
        await s.execute(
            service.filtered(
                select(
                    Invoice.status,
                    func.count(),
                    func.coalesce(func.sum(Invoice.total), 0),
                    func.coalesce(func.sum(Invoice.cgst), 0),
                    func.coalesce(func.sum(Invoice.sgst), 0),
                    func.coalesce(func.sum(Invoice.igst), 0),
                    func.coalesce(func.sum(Invoice.cess), 0),
                ).select_from(Invoice),
                org,
                **f.query(),
            ).group_by(Invoice.status)
        )
    ).all()
    return Summary(
        count=sum(int(r[1]) for r in rows),
        total=sum((_q(r[2]) for r in rows), ZERO),
        cgst=sum((_q(r[3]) for r in rows), ZERO),
        sgst=sum((_q(r[4]) for r in rows), ZERO),
        igst=sum((_q(r[5]) for r in rows), ZERO),
        cess=sum((_q(r[6]) for r in rows), ZERO),
        by_status=sorted(((r[0].value, int(r[1]), _q(r[2])) for r in rows), key=lambda t: t[0]),
    )
