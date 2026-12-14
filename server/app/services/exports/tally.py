"""Tally Prime purchase vouchers (Import Data > Vouchers). One voucher per approved/paid invoice:

    party (vendor) ledger   credit  +total
    purchase ledger         debit   -(total - taxes - round_off)   <- the balancing figure
    CGST / SGST / IGST / cess ledgers (when non-zero)   debit  -tax
    round-off ledger (when non-zero)                    debit  -round_off

Tally signs amounts: debit negative, credit positive, so every voucher sums to exactly zero.
Vendor ledgers are created under Sundry Creditors first (Tally ignores ones that exist)."""

import re
import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Any
from xml.sax.saxutils import escape, quoteattr

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Invoice, InvoiceStatus, TallySettings
from app.schemas.exports import InvoiceFilters
from app.services.exports import data
from app.services.invoices import service

ONLY = (InvoiceStatus.APPROVED, InvoiceStatus.PAID)
ZERO = Decimal("0.00")
_BAD = re.compile("[^\x09\x0a\x0d\x20-퟿-�\U00010000-\U0010ffff]")
COLS = [
    Invoice.id,
    Invoice.invoice_number,
    Invoice.invoice_date,
    Invoice.vendor_name,
    Invoice.vendor_gstin,
    Invoice.subtotal,
    Invoice.discount,
    Invoice.cgst,
    Invoice.sgst,
    Invoice.igst,
    Invoice.cess,
    Invoice.round_off,
    Invoice.total,
    Invoice.place_of_supply,
]


@dataclass(frozen=True)
class Voucher:
    number: str
    day: date
    party: str
    gstin: str | None
    total: Decimal
    taxes: tuple[tuple[str, Decimal], ...]  # (ledger kind, amount)
    round_off: Decimal


def _x(v: str) -> str:
    return escape(_BAD.sub("", v))


def _amt(v: Decimal) -> str:
    return f"{v:.2f}"


def build(rows: list[tuple[Any, ...]]) -> tuple[list[Voucher], int]:
    """(vouchers, skipped): an invoice without a date, vendor or total can't be posted."""
    out, skipped = [], 0
    for r in rows:
        inv_id, number, day, vendor, gstin, _sub, _disc, cgst, sgst, igst, cess, ro, total, _ = r
        if day is None or not vendor or total is None:
            skipped += 1
            continue
        taxes = tuple(
            (k, v) for k, v in (("cgst", cgst), ("sgst", sgst), ("igst", igst), ("cess", cess)) if v
        )
        out.append(
            Voucher(
                number or str(inv_id)[:8].upper(),
                day,
                vendor.strip(),
                gstin,
                total,
                taxes,
                ro or ZERO,
            )
        )
    return out, skipped


def voucher_xml(v: Voucher, t: TallySettings) -> str:
    ledger = {
        "cgst": t.cgst_ledger,
        "sgst": t.sgst_ledger,
        "igst": t.igst_ledger,
        "cess": t.cess_ledger,
    }
    tax_total = sum((a for _, a in v.taxes), ZERO)
    entries = [(v.party, v.total, True)]
    entries.append((t.purchase_ledger, -(v.total - tax_total - v.round_off), False))
    entries += [(ledger[k], -a, False) for k, a in v.taxes]
    if v.round_off:
        entries.append((t.round_off_ledger, -v.round_off, False))
    ymd = v.day.strftime("%Y%m%d")
    parts = [
        '<TALLYMESSAGE xmlns:UDF="TallyUDF">',
        f'<VOUCHER VCHTYPE={quoteattr(_BAD.sub("", t.voucher_type))} ACTION="Create" '
        'OBJVIEW="Accounting Voucher View">',
        f"<DATE>{ymd}</DATE><VOUCHERTYPENAME>{_x(t.voucher_type)}</VOUCHERTYPENAME>",
        f"<VOUCHERNUMBER>{_x(v.number)}</VOUCHERNUMBER><REFERENCE>{_x(v.number)}</REFERENCE>",
        f"<EFFECTIVEDATE>{ymd}</EFFECTIVEDATE><PARTYLEDGERNAME>{_x(v.party)}</PARTYLEDGERNAME>",
    ]
    if v.gstin:
        parts.append(f"<PARTYGSTIN>{_x(v.gstin)}</PARTYGSTIN>")
    parts.append(f"<NARRATION>Invoice {_x(v.number)} from {_x(v.party)}</NARRATION>")
    for name, amount, is_party in entries:
        parts.append(
            "<ALLLEDGERENTRIES.LIST>"
            f"<LEDGERNAME>{_x(name)}</LEDGERNAME>"
            f"<ISDEEMEDPOSITIVE>{'No' if amount >= 0 else 'Yes'}</ISDEEMEDPOSITIVE>"
            f"<ISPARTYLEDGER>{'Yes' if is_party else 'No'}</ISPARTYLEDGER>"
            f"<AMOUNT>{_amt(amount)}</AMOUNT>"
        )
        if is_party:
            parts.append(
                "<BILLALLOCATIONS.LIST>"
                f"<NAME>{_x(v.number)}</NAME><BILLTYPE>New Ref</BILLTYPE>"
                f"<AMOUNT>{_amt(amount)}</AMOUNT></BILLALLOCATIONS.LIST>"
            )
        parts.append("</ALLLEDGERENTRIES.LIST>")
    parts.append("</VOUCHER></TALLYMESSAGE>")
    return "".join(parts)


def ledger_xml(name: str, gstin: str | None) -> str:
    gst = f"<PARTYGSTIN>{_x(gstin)}</PARTYGSTIN>" if gstin else ""
    return (
        '<TALLYMESSAGE xmlns:UDF="TallyUDF">'
        f'<LEDGER NAME={quoteattr(_BAD.sub("", name))} ACTION="Create">'
        f"<NAME.LIST><NAME>{_x(name)}</NAME></NAME.LIST>"
        f"<PARENT>Sundry Creditors</PARENT><ISBILLWISEON>Yes</ISBILLWISEON>{gst}"
        "</LEDGER></TALLYMESSAGE>"
    )


async def load(s: AsyncSession, org: uuid.UUID, f: InvoiceFilters) -> tuple[list[Voucher], int]:
    rows = [r async for r in _rows(s, org, f)]
    return build(rows)


async def _rows(
    s: AsyncSession, org: uuid.UUID, f: InvoiceFilters
) -> AsyncIterator[tuple[Any, ...]]:
    stmt = service.filtered(select(*COLS).select_from(Invoice), org, **f.query())
    stmt = stmt.where(Invoice.status.in_(ONLY)).order_by(
        Invoice.invoice_date, Invoice.created_at, Invoice.id
    )
    result = await s.stream(stmt.execution_options(yield_per=data.BATCH))
    async for row in result:
        yield tuple(row)


def document(vouchers: list[Voucher], t: TallySettings) -> list[str]:
    """The whole file as chunks (the header, vendor ledgers, then one chunk per voucher)."""
    company = f"<SVCURRENTCOMPANY>{_x(t.company_name)}</SVCURRENTCOMPANY>" if t.company_name else ""
    head = (
        '<?xml version="1.0" encoding="UTF-8"?>\n<ENVELOPE><HEADER><TALLYREQUEST>Import Data'
        "</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME>"
        f"<STATICVARIABLES>{company}</STATICVARIABLES></REQUESTDESC><REQUESTDATA>"
    )
    vendors: dict[str, str | None] = {}
    for v in vouchers:
        vendors.setdefault(v.party, v.gstin)
    return [
        head,
        *(ledger_xml(n, g) for n, g in vendors.items()),
        *(voucher_xml(v, t) for v in vouchers),
        "</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>\n",
    ]
