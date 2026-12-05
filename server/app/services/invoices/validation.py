"""Deterministic invoice validation. Pure functions: no I/O, no clock (today is passed in).

The AI proposes values; this module checks them with arithmetic and GST rules.
"""

from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Literal

from app.services.invoices.gst import (
    GST_SLABS,
    STATES,
    gstin_problem,
    normalize,
    pan_of,
    state_code,
)

Sev = Literal["ERROR", "WARNING", "INFO"]
D0 = Decimal(0)
TOLERANCE = Decimal("1.00")  # rupees, for totals
LINE_TOLERANCE = Decimal("0.05")  # per line, for qty x price
HALF_TOLERANCE = Decimal("0.02")  # CGST vs SGST rounding
REQUIRED = ("vendor_name", "invoice_number", "invoice_date", "total")
LABELS = {
    "vendor_name": "Vendor name",
    "vendor_gstin": "Vendor GSTIN",
    "buyer_gstin": "Buyer GSTIN",
    "invoice_number": "Invoice number",
    "invoice_date": "Invoice date",
    "due_date": "Due date",
    "total": "Total",
    "subtotal": "Subtotal",
    "place_of_supply": "Place of supply",
    "cgst": "CGST",
    "sgst": "SGST",
    "igst": "IGST",
}


@dataclass(frozen=True)
class Line:
    description: str = ""
    quantity: Decimal | None = None
    unit_price: Decimal | None = None
    tax_rate: Decimal | None = None
    amount: Decimal | None = None


@dataclass(frozen=True)
class Data:
    vendor_name: str | None = None
    vendor_gstin: str | None = None
    buyer_gstin: str | None = None
    invoice_number: str | None = None
    invoice_date: date | None = None
    due_date: date | None = None
    place_of_supply: str | None = None
    subtotal: Decimal | None = None
    cgst: Decimal | None = None
    sgst: Decimal | None = None
    igst: Decimal | None = None
    cess: Decimal | None = None
    discount: Decimal | None = None
    round_off: Decimal | None = None
    total: Decimal | None = None
    lines: tuple[Line, ...] = ()


@dataclass(frozen=True)
class Duplicates:
    """Other invoices in the same organization, found by the caller (one id is enough to link)."""

    same_number: str | None = None
    same_total_and_date: str | None = None


@dataclass(frozen=True)
class Issue:
    code: str
    severity: Sev
    message: str
    field: str | None = None
    related: str | None = None


def _inr(v: Decimal) -> str:
    return f"₹{v:,.2f}"


def _n(v: Decimal | None) -> Decimal:
    return v if v is not None else D0


def _present(v: object) -> bool:
    return v is not None and (not isinstance(v, str) or v.strip() != "")


def _gstin_issues(name: str, value: str | None) -> list[Issue]:
    if not _present(value):
        return []
    label = LABELS[name]
    problem = gstin_problem(value)
    msgs = {
        "format": f"{label} isn't a valid GSTIN. It must be 15 characters, like 27AAPFU0939F1ZV.",
        "state": f"{label} starts with an unknown state code ({normalize(value)[:2]}).",
        "checksum": f"{label} has an invalid check character, so it is probably misread.",
    }
    if problem:
        code = {"format": "GSTIN_FORMAT", "state": "GSTIN_STATE", "checksum": "GSTIN_CHECKSUM"}
        return [Issue(code[problem], "ERROR", msgs[problem], name)]
    return []


def _tax_type(d: Data) -> list[Issue]:
    out: list[Issue] = []
    vendor_state = state_code(normalize(d.vendor_gstin)[:2]) if d.vendor_gstin else None
    supply = state_code(d.place_of_supply) or (
        normalize(d.buyer_gstin)[:2]
        if d.buyer_gstin and normalize(d.buyer_gstin)[:2] in STATES
        else None
    )
    cgst, sgst, igst = _n(d.cgst), _n(d.sgst), _n(d.igst)
    if abs(cgst - sgst) > HALF_TOLERANCE:
        out.append(
            Issue(
                "TAX_SPLIT_UNEQUAL",
                "ERROR",
                f"CGST ({_inr(cgst)}) and SGST ({_inr(sgst)}) must be equal halves.",
                "sgst",
            )
        )
    if vendor_state is None or supply is None:
        return out
    if vendor_state == supply:
        if igst > D0:
            out.append(
                Issue(
                    "TAX_TYPE_MISMATCH",
                    "ERROR",
                    f"Supplier and place of supply are both in {STATES[supply]}, so tax should be "
                    "CGST + SGST, not IGST.",
                    "igst",
                )
            )
        elif (
            cgst == D0
            and sgst == D0
            and d.total is not None
            and d.subtotal
            and d.total > d.subtotal
        ):
            out.append(
                Issue(
                    "TAX_TYPE_MISMATCH",
                    "ERROR",
                    "Expected CGST and SGST for a "
                    f"same-state supply ({STATES[supply]}), but none were found.",
                    "cgst",
                )
            )
    else:
        if cgst > D0 or sgst > D0:
            out.append(
                Issue(
                    "TAX_TYPE_MISMATCH",
                    "ERROR",
                    f"Supplier is in {STATES[vendor_state]} and supply is to {STATES[supply]}, "
                    "so tax should be IGST only.",
                    "igst",
                )
            )
        elif igst == D0 and d.subtotal and d.total and d.total > d.subtotal:
            out.append(
                Issue(
                    "TAX_TYPE_MISMATCH",
                    "ERROR",
                    "Expected IGST for an inter-state supply, but none was found.",
                    "igst",
                )
            )
    return out


def _math(d: Data) -> list[Issue]:
    out: list[Issue] = []
    for i, ln in enumerate(d.lines, 1):
        if ln.quantity is not None and ln.unit_price is not None and ln.amount is not None:
            expected = ln.quantity * ln.unit_price
            if abs(expected - ln.amount) > max(
                LINE_TOLERANCE, expected.copy_abs() * Decimal("0.001")
            ):
                out.append(
                    Issue(
                        "LINE_AMOUNT",
                        "WARNING",
                        f"Line {i}: {ln.quantity:g} × {_inr(ln.unit_price)} = {_inr(expected)}, "
                        f"but the amount is {_inr(ln.amount)}.",
                        "line_items",
                    )
                )
        if ln.tax_rate is not None and ln.tax_rate not in GST_SLABS:
            out.append(
                Issue(
                    "TAX_RATE_SLAB",
                    "WARNING",
                    f"Line {i}: {ln.tax_rate:g}% is not a standard GST rate.",
                    "line_items",
                )
            )
    amounts = [ln.amount for ln in d.lines if ln.amount is not None]
    if amounts and d.subtotal is not None:
        s = sum(amounts, D0)
        if abs(s - d.subtotal) > TOLERANCE:
            out.append(
                Issue(
                    "LINES_SUBTOTAL",
                    "ERROR",
                    f"Line items add up to {_inr(s)}, but the subtotal is {_inr(d.subtotal)}.",
                    "subtotal",
                )
            )
    rated = [ln for ln in d.lines if ln.tax_rate is not None and ln.amount is not None]
    if (
        rated
        and len(rated) == len(d.lines)
        and any(v is not None for v in (d.cgst, d.sgst, d.igst))
    ):
        expected_tax = sum(((ln.amount or D0) * (ln.tax_rate or D0) / 100 for ln in rated), D0)
        actual = _n(d.cgst) + _n(d.sgst) + _n(d.igst)
        if abs(expected_tax - actual) > TOLERANCE + LINE_TOLERANCE * len(rated):
            out.append(
                Issue(
                    "TAX_RATE_MISMATCH",
                    "WARNING",
                    f"Tax at the line rates should be about {_inr(expected_tax)}, "
                    f"but the invoice shows {_inr(actual)}.",
                    "cgst",
                )
            )
    if d.total is not None and d.subtotal is not None:
        expected = (
            d.subtotal
            + _n(d.cgst)
            + _n(d.sgst)
            + _n(d.igst)
            + _n(d.cess)
            - _n(d.discount)
            + _n(d.round_off)
        )
        if abs(expected - d.total) > TOLERANCE:
            out.append(
                Issue(
                    "TOTAL_MISMATCH",
                    "ERROR",
                    f"Subtotal + taxes - discount ± round-off = {_inr(expected)}, "
                    f"but the total is {_inr(d.total)}.",
                    "total",
                )
            )
    return out


def _dates(d: Data, today: date) -> list[Issue]:
    out: list[Issue] = []
    if d.invoice_date and d.invoice_date > today:
        out.append(
            Issue("DATE_FUTURE", "ERROR", "The invoice date is in the future.", "invoice_date")
        )
    if d.invoice_date and d.due_date and d.due_date < d.invoice_date:
        out.append(
            Issue(
                "DUE_BEFORE_INVOICE",
                "ERROR",
                "The due date is before the invoice date.",
                "due_date",
            )
        )
    return out


def validate(
    d: Data,
    *,
    today: date,
    confidence: dict[str, float] | None = None,
    duplicates: Duplicates | None = None,
    low_confidence: float = 0.6,
) -> list[Issue]:
    out: list[Issue] = []
    for name in REQUIRED:
        if not _present(getattr(d, name)):
            out.append(Issue("MISSING_FIELD", "ERROR", f"{LABELS[name]} is missing.", name))
    if not _present(d.vendor_gstin):
        out.append(
            Issue(
                "MISSING_GSTIN",
                "WARNING",
                "No vendor GSTIN found. Input tax credit needs one.",
                "vendor_gstin",
            )
        )
    out += _gstin_issues("vendor_gstin", d.vendor_gstin)
    out += _gstin_issues("buyer_gstin", d.buyer_gstin)
    if pan := pan_of(d.vendor_gstin):
        if not gstin_problem(d.vendor_gstin):
            out.append(
                Issue("PAN_DERIVED", "INFO", f"Vendor PAN from GSTIN: {pan}.", "vendor_gstin")
            )
    out += _tax_type(d) + _math(d) + _dates(d, today)
    for name, conf in (confidence or {}).items():
        if conf < low_confidence and name in LABELS and _present(getattr(d, name, None)):
            required = name in REQUIRED
            out.append(
                Issue(
                    "LOW_CONFIDENCE",
                    "WARNING" if required else "INFO",
                    f"{LABELS[name]} may be misread. Check it against the document.",
                    name,
                )
            )
    if duplicates:
        if duplicates.same_number:
            out.append(
                Issue(
                    "DUPLICATE_INVOICE",
                    "ERROR",
                    "This vendor already has an invoice with this number.",
                    "invoice_number",
                    duplicates.same_number,
                )
            )
        elif duplicates.same_total_and_date:
            out.append(
                Issue(
                    "POSSIBLE_DUPLICATE",
                    "WARNING",
                    "Another invoice from this vendor has the same total and date.",
                    "total",
                    duplicates.same_total_and_date,
                )
            )
    return out


def needs_review(issues: list[tuple[Issue, bool]]) -> bool:
    """issues are (issue, resolved): True if an ERROR or low-confidence required field is open."""
    return any(
        not resolved
        and (i.severity == "ERROR" or (i.code == "LOW_CONFIDENCE" and i.severity == "WARNING"))
        for i, resolved in issues
    )
