"""Generated sample invoices with known values: ground truth for extraction accuracy tests.

Each sample yields the invoice text, OCR-style words with 0-1 bounding boxes (as the Phase 3
pipeline stores them), a PDF rendering, and the expected field values.
"""

import io
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any

from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

from app.services.invoices.gst import CHARS, checksum_char


def gstin(state: str, pan: str, entity: str = "1") -> str:
    body = f"{state}{pan}{entity}Z"
    return body + checksum_char(body)


SELLER_MH = gstin("27", "AAPFU0939F")  # 27AAPFU0939F1ZV
SELLER_KA = gstin("29", "AAGCB7383J")  # 29AAGCB7383J1Z4
BUYER_MH = gstin("27", "AABCT3518Q")
BUYER_DL = gstin("07", "AAACR5055K")
assert SELLER_MH == "27AAPFU0939F1ZV" and SELLER_KA == "29AAGCB7383J1Z4" and CHARS


def inr(v: Decimal | str) -> str:
    """Indian digit grouping: 1,23,456.00."""
    d = Decimal(v)
    whole, frac = f"{d:.2f}".split(".")
    head, tail = whole[:-3], whole[-3:]
    groups: list[str] = []
    while len(head) > 2:
        groups.insert(0, head[-2:])
        head = head[:-2]
    if head:
        groups.insert(0, head)
    return ",".join([*groups, tail]) + "." + frac


@dataclass
class Sample:
    name: str
    expected: dict[str, Any]
    lines: list[str]
    items: list[dict[str, Any]] = field(default_factory=list)

    @property
    def text(self) -> str:
        return "\n".join(self.lines)

    def words(self) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        n = len(self.lines) + 2
        for row, line in enumerate(self.lines):
            x = 0.06
            for token in line.split():
                w = 0.0125 * len(token) + 0.006
                out.append(
                    {
                        "text": token,
                        "confidence": 96.0,
                        "bbox": [
                            round(x, 4),
                            round((row + 1) / n, 4),
                            round(x + w, 4),
                            round((row + 1) / n + 0.018, 4),
                        ],
                    }
                )
                x += w + 0.012
        return out

    def pdf(self) -> bytes:
        buf = io.BytesIO()
        c = canvas.Canvas(buf, pagesize=A4)
        c.setFont("Helvetica", 10)
        y = 800
        for line in self.lines:
            c.drawString(40, y, line)
            y -= 16
        c.showPage()
        c.save()
        return buf.getvalue()


def _build(
    name: str,
    *,
    vendor: str,
    vgstin: str,
    buyer: str,
    bgstin: str,
    number: str,
    date_text: str,
    iso_date: str,
    due_text: str | None,
    iso_due: str | None,
    pos: str,
    items: list[tuple[str, str, int, str, str, int]],
    discount: str = "0.00",
    round_off: str = "0.00",
) -> Sample:
    """items: (description, hsn, qty, unit, unit_price, tax_rate)."""
    same_state = vgstin[:2] == bgstin[:2]
    rows, sub, tax = [], Decimal(0), Decimal(0)
    for i, (desc, hsn, qty, unit, price, rate) in enumerate(items, 1):
        amount = Decimal(qty) * Decimal(price)
        sub += amount
        tax += amount * rate / 100
        rows.append(f"{i} {desc} {hsn} {qty} {unit} {inr(price)} {inr(amount)} {rate}%")
    taxable = sub - Decimal(discount)
    tax = (taxable * (tax / sub)).quantize(Decimal("0.01")) if sub else Decimal(0)
    cgst = sgst = (tax / 2).quantize(Decimal("0.01")) if same_state else Decimal(0)
    igst = Decimal(0) if same_state else tax
    total = taxable + cgst + sgst + igst + Decimal(round_off)
    lines = [
        vendor,
        "TAX INVOICE",
        f"GSTIN: {vgstin}",
        f"Invoice No: {number}",
        f"Invoice Date: {date_text}",
    ]
    if due_text:
        lines.append(f"Due Date: {due_text}")
    lines += [
        f"Place of Supply: {pos}",
        "Bill To:",
        buyer,
        f"GSTIN: {bgstin}",
        "# Description HSN Qty Unit Rate Amount GST",
        *rows,
        f"Sub Total {inr(sub)}",
    ]
    if Decimal(discount):
        lines.append(f"Discount {inr(discount)}")
    if same_state:
        lines += [f"CGST @ 9% {inr(cgst)}", f"SGST @ 9% {inr(sgst)}"]
    else:
        lines.append(f"IGST @ 18% {inr(igst)}")
    if Decimal(round_off):
        lines.append(f"Round Off {round_off}")
    lines.append(f"Grand Total Rs. {inr(total)}")
    expected: dict[str, Any] = {
        "vendor_name": vendor,
        "vendor_gstin": vgstin,
        "buyer_name": buyer,
        "buyer_gstin": bgstin,
        "invoice_number": number,
        "invoice_date": iso_date,
        "due_date": iso_due,
        "place_of_supply": pos,
        "subtotal": f"{sub:.2f}",
        "cgst": f"{cgst:.2f}" if same_state else None,
        "sgst": f"{sgst:.2f}" if same_state else None,
        "igst": None if same_state else f"{igst:.2f}",
        "total": f"{total:.2f}",
    }
    if Decimal(discount):
        expected["discount"] = f"{Decimal(discount):.2f}"
    if Decimal(round_off):
        expected["round_off"] = f"{Decimal(round_off):.2f}"
    return Sample(
        name,
        expected,
        lines,
        [
            dict(
                zip(
                    ("description", "hsn_sac", "quantity", "unit", "unit_price", "tax_rate"),
                    it,
                    strict=True,
                )
            )
            for it in items
        ],
    )


def all_samples() -> list[Sample]:
    return [
        _build(
            "intra-state",
            vendor="Sharma Hardware Pvt Ltd",
            vgstin=SELLER_MH,
            buyer="Acme Traders",
            bgstin=BUYER_MH,
            number="INV-2026-0042",
            date_text="05/12/2026",
            iso_date="2026-12-05",
            due_text="04/01/2027",
            iso_due="2027-01-04",
            pos="27-Maharashtra",
            items=[
                ("Steel bolts", "7318", 100, "pcs", "12.50", 18),
                ("Hex nuts", "7318", 200, "pcs", "4.00", 18),
            ],
        ),
        _build(
            "inter-state",
            vendor="Bengaluru Tech Supplies",
            vgstin=SELLER_KA,
            buyer="Delhi Retail Co",
            bgstin=BUYER_DL,
            number="BTS/25-26/118",
            date_text="12-11-2026",
            iso_date="2026-11-12",
            due_text="12-12-2026",
            iso_due="2026-12-12",
            pos="07-Delhi",
            items=[("Laptop stand", "9403", 10, "nos", "1,850.00".replace(",", ""), 18)],
        ),
        _build(
            "large-indian-format",
            vendor="Mehta Industrial Works",
            vgstin=SELLER_MH,
            buyer="Acme Traders",
            bgstin=BUYER_MH,
            number="MIW-9087",
            date_text="3 Nov 2026",
            iso_date="2026-11-03",
            due_text=None,
            iso_due=None,
            pos="27-Maharashtra",
            items=[
                ("CNC machine part", "8466", 4, "nos", "31250.00", 18),
                ("Calibration service", "9987", 1, "nos", "85000.00", 18),
            ],
        ),
        _build(
            "discount-roundoff",
            vendor="Green Leaf Stationers",
            vgstin=SELLER_MH,
            buyer="Acme Traders",
            bgstin=BUYER_MH,
            number="GL-0007",
            date_text="21.10.2026",
            iso_date="2026-10-21",
            due_text="20.11.2026",
            iso_due="2026-11-20",
            pos="27-Maharashtra",
            discount="100.00",
            round_off="0.20",
            items=[("A4 paper reams", "4802", 50, "pcs", "245.00", 18)],
        ),
        _build(
            "short-year",
            vendor="Kaveri Foods",
            vgstin=SELLER_KA,
            buyer="Delhi Retail Co",
            bgstin=BUYER_DL,
            number="KF2610",
            date_text="01/09/26",
            iso_date="2026-09-01",
            due_text=None,
            iso_due=None,
            pos="07-Delhi",
            items=[("Basmati rice 25kg", "1006", 40, "box", "1,420.00".replace(",", ""), 18)],
        ),
    ]
