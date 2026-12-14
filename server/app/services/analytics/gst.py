"""GST input tax credit report for one month.

Only APPROVED and PAID invoices dated in the month count. An invoice whose vendor GSTIN is missing
or invalid can't support a credit claim, so it is left out of every total and listed separately
with the reason. Rate-wise figures come from line items (taxable = line amount, tax = amount x
rate); an invoice without lines goes under "No line items" using its stated tax."""

import re
import uuid
from calendar import monthrange
from collections import defaultdict
from datetime import date
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.models import Document, Invoice, InvoiceStatus
from app.schemas.analytics import GstBucket, GstExcluded, GstRate, GstReport
from app.services.invoices.gst import gstin_problem, normalize

CENT = Decimal("0.01")
ZERO = Decimal("0.00")
REASON = {
    "format": "GSTIN format is invalid",
    "state": "GSTIN has an unknown state code",
    "checksum": "GSTIN checksum is wrong",
}


def month_range(month: str) -> tuple[date, date]:
    if not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", month):
        raise AppError("Month must look like 2026-11.", status_code=422, code="bad_month")
    y, m = int(month[:4]), int(month[5:])
    return date(y, m, 1), date(y, m, monthrange(y, m)[1])


def _d(v: Decimal | None) -> Decimal:
    return v if v is not None else ZERO


class _Acc:
    def __init__(self, key: str) -> None:
        self.key = key
        self.taxable = self.cgst = self.sgst = self.igst = self.cess = ZERO
        self.count = 0

    def add(self, inv: Invoice) -> None:
        self.taxable += _d(inv.subtotal) - _d(inv.discount)
        self.cgst += _d(inv.cgst)
        self.sgst += _d(inv.sgst)
        self.igst += _d(inv.igst)
        self.cess += _d(inv.cess)
        self.count += 1

    def out(self) -> GstBucket:
        return GstBucket(
            key=self.key,
            taxable=self.taxable,
            cgst=self.cgst,
            sgst=self.sgst,
            igst=self.igst,
            cess=self.cess,
            count=self.count,
        )


def build(month: str, invoices: list[Invoice]) -> GstReport:
    total = _Acc("Total")
    vendors: dict[str, _Acc] = defaultdict(lambda: _Acc(""))
    rates: dict[str, list[Decimal]] = defaultdict(lambda: [ZERO, ZERO])
    excluded: list[GstExcluded] = []
    for inv in invoices:
        problem = gstin_problem(inv.vendor_gstin) if inv.vendor_gstin else "missing"
        if problem is not None:
            excluded.append(
                GstExcluded(
                    invoice_id=str(inv.id),
                    invoice_number=inv.invoice_number,
                    vendor_name=inv.vendor_name,
                    vendor_gstin=inv.vendor_gstin,
                    total=inv.total,
                    reason="Vendor GSTIN is missing" if problem == "missing" else REASON[problem],
                )
            )
            continue
        total.add(inv)
        gstin = normalize(inv.vendor_gstin)
        acc = vendors[gstin]
        acc.key = f"{inv.vendor_name or 'Unknown vendor'} ({gstin})"
        acc.add(inv)
        lines = [li for li in inv.line_items if li.amount is not None and li.tax_rate is not None]
        if lines:
            for li in lines:
                r = rates[f"{li.tax_rate.normalize():f}%"]  # type: ignore[union-attr]
                r[0] += _d(li.amount)
                r[1] += (_d(li.amount) * _d(li.tax_rate) / 100).quantize(CENT, ROUND_HALF_UP)
        else:
            r = rates["No line items"]
            r[0] += _d(inv.subtotal) - _d(inv.discount)
            r[1] += _d(inv.cgst) + _d(inv.sgst) + _d(inv.igst) + _d(inv.cess)
    return GstReport(
        month=month,
        totals=total.out(),
        vendors=sorted((v.out() for v in vendors.values()), key=lambda b: b.key.lower()),
        rates=[
            GstRate(rate=k, taxable=v[0], tax=v[1])
            for k, v in sorted(rates.items(), key=lambda kv: _rate_sort(kv[0]))
        ],
        excluded=excluded,
    )


def _rate_sort(label: str) -> tuple[int, Decimal]:
    return (0, Decimal(label[:-1])) if label.endswith("%") else (1, ZERO)


async def report(s: AsyncSession, org: uuid.UUID, month: str) -> GstReport:
    lo, hi = month_range(month)
    rows = (
        (
            await s.execute(
                select(Invoice)
                .join(Document, Document.id == Invoice.id)
                .where(
                    Invoice.organization_id == org,
                    Document.deleted_at.is_(None),
                    Invoice.status.in_((InvoiceStatus.APPROVED, InvoiceStatus.PAID)),
                    Invoice.invoice_date >= lo,
                    Invoice.invoice_date <= hi,
                )
                .order_by(Invoice.invoice_date, Invoice.invoice_number, Invoice.id)
            )
        )
        .scalars()
        .unique()
        .all()
    )
    return build(month, list(rows))
