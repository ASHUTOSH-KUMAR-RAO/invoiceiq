"""Parsers for the messy ways Indian invoices write dates and amounts."""

import re
from datetime import date
from decimal import Decimal, InvalidOperation

MONTHS = {
    m: i
    for i, m in enumerate(
        ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], 1
    )
}
AMOUNT_RE = re.compile(r"[-−]?\(?\d[\d,]*(?:\.\d{1,3})?\)?")
_NUM_DATE = re.compile(r"\b(\d{1,2})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(\d{4}|\d{2})\b")
_ISO_DATE = re.compile(r"\b(\d{4})-(\d{2})-(\d{2})\b")
_DMY_TEXT = re.compile(
    r"\b(\d{1,2})(?:st|nd|rd|th)?[\s\-/.,]+([A-Za-z]{3,9})\.?[\s\-/.,]+(\d{4}|\d{2})\b"
)
_MDY_TEXT = re.compile(r"\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b")
DATE_FINDERS = (_ISO_DATE, _NUM_DATE, _DMY_TEXT, _MDY_TEXT)


def _year(y: str) -> int:
    n = int(y)
    return n if len(y) == 4 else 2000 + n


def _make(y: int, m: int, d: int) -> date | None:
    try:
        return date(y, m, d)
    except ValueError:
        return None


def parse_date(text: str | None) -> date | None:
    """First date in `text`. Indian order: 05/12/2026 is 5 December. Two-digit years are 20xx."""
    if not text:
        return None
    if m := _ISO_DATE.search(text):
        return _make(int(m[1]), int(m[2]), int(m[3]))
    if m := _NUM_DATE.search(text):
        return _make(_year(m[3]), int(m[2]), int(m[1]))
    if m := _DMY_TEXT.search(text):
        mon = MONTHS.get(m[2][:3].lower())
        return _make(_year(m[3]), mon, int(m[1])) if mon else None
    if m := _MDY_TEXT.search(text):
        mon = MONTHS.get(m[1][:3].lower())
        return _make(int(m[3]), mon, int(m[2])) if mon else None
    return None


def parse_amount(text: str | int | float | Decimal | None) -> Decimal | None:
    """'₹ 1,23,456.50', 'Rs. 500/-', '(40.00)' and plain numbers -> Decimal. Never floats."""
    if text is None or isinstance(text, bool):
        return None
    if isinstance(text, Decimal):
        return text
    if isinstance(text, int | float):
        return Decimal(str(text))
    s = re.sub(r"(?i)₹|rs\.?|inr|/-|\s", "", text).replace("−", "-")
    neg = s.startswith("(") and s.endswith(")") or s.startswith("-")
    s = s.strip("()-").replace(",", "")
    if not re.fullmatch(r"\d+(\.\d+)?", s):
        return None
    try:
        v = Decimal(s)
    except InvalidOperation:
        return None
    return -v if neg else v


def money(v: Decimal | None) -> Decimal | None:
    return v.quantize(Decimal("0.01")) if v is not None else None
