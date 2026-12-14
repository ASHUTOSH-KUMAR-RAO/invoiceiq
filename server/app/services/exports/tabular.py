"""CSV and Excel writers. CSV is streamed row by row; Excel is built in openpyxl's write-only mode
(rows go to a temp file, not memory) and then sent in chunks."""

import csv
import io
import tempfile
import uuid
from collections.abc import AsyncIterator, Iterator
from datetime import date, datetime, timedelta
from decimal import Decimal
from enum import Enum
from typing import IO, Any

from openpyxl import Workbook
from openpyxl.cell import WriteOnlyCell
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import utcnow
from app.schemas.analytics import GstReport
from app.schemas.exports import InvoiceFilters
from app.services.exports import data
from app.services.exports.safe import text

BOM = "﻿"  # so Excel reads UTF-8 (Hindi vendor names) correctly
# Lakh/crore grouping: 12,34,567.89
INR_FORMAT = r"[>=10000000]##\,##\,##\,##0.00;[>=100000]##\,##\,##0.00;##,##0.00"
DATE_FORMAT = "dd-mmm-yyyy"
HEAD_FONT = Font(bold=True, color="FFFFFF")
HEAD_FILL = PatternFill("solid", fgColor="1F3D33")
CHUNK = 64 * 1024


def _plain(v: Any) -> Any:
    return v.value if isinstance(v, Enum) else v


def _csv_value(v: Any) -> str:
    v = _plain(v)
    if v is None:
        return ""
    if isinstance(v, Decimal):
        return f"{v:f}"
    if isinstance(v, datetime | date):
        return v.isoformat()
    return str(text(v))


async def csv_chunks(
    s: AsyncSession, org: uuid.UUID, f: InvoiceFilters, *, lines: bool = False
) -> AsyncIterator[bytes]:
    cols = data.LINE_COLUMNS if lines else data.INVOICE_COLUMNS
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow([h for h, _ in cols])
    yield (BOM + buf.getvalue()).encode()
    buf.seek(0)
    buf.truncate()
    n = 0
    async for row in data.stream_rows(s, org, f, lines=lines):
        w.writerow([_csv_value(v) for v in row])
        n += 1
        if n % 200 == 0:
            yield buf.getvalue().encode()
            buf.seek(0)
            buf.truncate()
    if buf.tell():
        yield buf.getvalue().encode()


def _cell(ws: Any, v: Any, header: str | None = None, *, bold: bool = False) -> Any:
    v = _plain(v)
    if isinstance(v, datetime):
        v = v.replace(tzinfo=None)
    c = WriteOnlyCell(ws, value=text(v))
    if isinstance(v, str):
        c.data_type = "s"  # never a formula, whatever it starts with
    if isinstance(v, Decimal) and header in data.MONEY_HEADERS or header == "money":
        c.number_format = INR_FORMAT
    elif isinstance(v, datetime):
        c.number_format = "dd-mmm-yyyy hh:mm"
    elif isinstance(v, date):
        c.number_format = DATE_FORMAT
    if bold:
        c.font = Font(bold=True)
    return c


def _head(ws: Any, headers: list[str], widths: list[int] | None = None) -> None:
    for i, w in enumerate(widths or [max(12, len(h) + 4) for h in headers], 1):
        ws.column_dimensions[get_column_letter(i)].width = w
    ws.freeze_panes = "A2"
    cells = []
    for h in headers:
        c = WriteOnlyCell(ws, value=h)
        c.font, c.fill = HEAD_FONT, HEAD_FILL
        c.alignment = Alignment(vertical="center")
        cells.append(c)
    ws.append(cells)


def _finish(wb: Workbook) -> IO[bytes]:
    out = tempfile.SpooledTemporaryFile(max_size=8 * 1024 * 1024)  # noqa: SIM115
    wb.save(out)
    out.seek(0)
    return out


def file_chunks(f: IO[bytes]) -> Iterator[bytes]:
    try:
        while chunk := f.read(CHUNK):
            yield chunk
    finally:
        f.close()


async def invoices_xlsx(
    s: AsyncSession, org: uuid.UUID, org_name: str, f: InvoiceFilters
) -> IO[bytes]:
    wb = Workbook(write_only=True)
    summary_ws = wb.create_sheet("Summary")
    inv_ws = wb.create_sheet("Invoices")
    line_ws = wb.create_sheet("Line items")

    sm = await data.summary(s, org, f)
    summary_ws.column_dimensions["A"].width = 30
    summary_ws.column_dimensions["B"].width = 22
    summary_ws.column_dimensions["C"].width = 22
    summary_ws.append([_cell(summary_ws, f"InvoiceIQ invoice export: {org_name}", bold=True)])
    ist = utcnow() + timedelta(hours=5, minutes=30)
    summary_ws.append(["Generated (IST)", ist.strftime("%Y-%m-%d %H:%M")])
    applied = {k: v for k, v in f.stored().items()} or {"filters": "none"}
    for k, v in applied.items():
        summary_ws.append([_cell(summary_ws, f"Filter: {k}"), _cell(summary_ws, str(v))])
    summary_ws.append([])
    summary_ws.append([_cell(summary_ws, "Invoices", bold=True), _cell(summary_ws, sm.count)])
    for label, v in (
        ("Total", sm.total),
        ("CGST", sm.cgst),
        ("SGST", sm.sgst),
        ("IGST", sm.igst),
        ("Cess", sm.cess),
    ):
        summary_ws.append([_cell(summary_ws, label, bold=True), _cell(summary_ws, v, "money")])
    summary_ws.append([])
    summary_ws.append([_cell(summary_ws, h, bold=True) for h in ("Status", "Invoices", "Amount")])
    for status, n, amount in sm.by_status:
        summary_ws.append(
            [_cell(summary_ws, status), _cell(summary_ws, n), _cell(summary_ws, amount, "money")]
        )

    _head(
        inv_ws,
        [h for h, _ in data.INVOICE_COLUMNS],
        [18, 14, 14, 30, 18, 18, 18, 20, 9, 14, 12, 12, 12, 12, 10, 10, 14, 14, 14, 20, 28, 18],
    )
    async for row in data.stream_rows(s, org, f):
        inv_ws.append(
            [_cell(inv_ws, v, h) for v, (h, _) in zip(row, data.INVOICE_COLUMNS, strict=True)]
        )
    _head(line_ws, [h for h, _ in data.LINE_COLUMNS], [18, 30, 7, 44, 11, 10, 8, 12, 10, 14])
    async for row in data.stream_rows(s, org, f, lines=True):
        line_ws.append(
            [_cell(line_ws, v, h) for v, (h, _) in zip(row, data.LINE_COLUMNS, strict=True)]
        )
    return _finish(wb)


def gst_xlsx(rep: GstReport, org_name: str) -> IO[bytes]:
    wb = Workbook(write_only=True)
    sm = wb.create_sheet("Summary")
    sm.column_dimensions["A"].width = 34
    sm.column_dimensions["B"].width = 20
    sm.append([_cell(sm, f"GST input tax credit, {rep.month}: {org_name}", bold=True)])
    sm.append(["Basis", "Approved and paid invoices dated in the month, valid vendor GSTIN only"])
    t = rep.totals
    for label, v in (
        ("Taxable value", t.taxable),
        ("CGST", t.cgst),
        ("SGST", t.sgst),
        ("IGST", t.igst),
        ("Cess", t.cess),
        ("Total input tax credit", t.cgst + t.sgst + t.igst + t.cess),
    ):
        sm.append([_cell(sm, label, bold=True), _cell(sm, v, "money")])
    sm.append([_cell(sm, "Invoices included", bold=True), _cell(sm, t.count)])
    sm.append([_cell(sm, "Invoices excluded (GSTIN)", bold=True), _cell(sm, len(rep.excluded))])

    vw = wb.create_sheet("Vendor-wise")
    _head(
        vw,
        ["Vendor (GSTIN)", "Invoices", "Taxable value", "CGST", "SGST", "IGST", "Cess"],
        [46, 10, 16, 14, 14, 14, 12],
    )
    for b in rep.vendors:
        vw.append(
            [
                _cell(vw, b.key),
                _cell(vw, b.count),
                *(_cell(vw, v, "money") for v in (b.taxable, b.cgst, b.sgst, b.igst, b.cess)),
            ]
        )
    rw = wb.create_sheet("Rate-wise")
    _head(rw, ["Tax rate", "Taxable value", "Tax"], [16, 18, 16])
    for r in rep.rates:
        rw.append([_cell(rw, r.rate), _cell(rw, r.taxable, "money"), _cell(rw, r.tax, "money")])
    ex = wb.create_sheet("Excluded")
    _head(ex, ["Invoice number", "Vendor", "Vendor GSTIN", "Total", "Reason"], [18, 30, 18, 14, 40])
    for e in rep.excluded:
        ex.append(
            [
                _cell(ex, e.invoice_number),
                _cell(ex, e.vendor_name),
                _cell(ex, e.vendor_gstin),
                _cell(ex, e.total, "money"),
                _cell(ex, e.reason),
            ]
        )
    return _finish(wb)
