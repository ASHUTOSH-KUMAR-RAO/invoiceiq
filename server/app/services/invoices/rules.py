"""Rule-based extraction from OCR text: the pre-pass that cross-checks the model, and the
fallback used whenever the model is unavailable. Deterministic, no network."""

import re
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any

from app.services.invoices.gst import GSTIN_RE, PAN_RE, gstin_problem, normalize
from app.services.invoices.parse import AMOUNT_RE, parse_amount, parse_date

GSTIN_FIND = re.compile(r"\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b")
PAN_FIND = re.compile(r"\b[A-Z]{5}\d{4}[A-Z]\b")
_INV_NO = re.compile(
    r"(?i)\b(?:tax\s+)?(?:invoice|bill|inv)\s*(?:no\.?|number|num\.?|#)\s*[:\-#.]?\s*"
    r"([A-Za-z0-9][A-Za-z0-9/\-_.]{1,29})"
)
_UNITS = r"(?:pcs?|nos?|kgs?|kg|ltrs?|mtrs?|box(?:es)?|units?|sets?|hrs?|days?|months?)"
_SKIP_VENDOR = re.compile(r"(?i)invoice|original|duplicate|bill of supply|gst|^\W*$|e-?way|irn")
_BUYER_LABEL = re.compile(
    r"(?i)bill(?:ed)?\s*to|buyer|customer|consignee|ship(?:ped)?\s*to|recipient"
)
_STOP_LINE = re.compile(
    r"(?i)total|cgst|sgst|igst|cess|discount|round|amount|tax|grand|balance|bank"
)

AMOUNT_LABELS: dict[str, re.Pattern[str]] = {
    "subtotal": re.compile(r"(?i)sub\s*-?\s*total|taxable\s+(?:value|amount)|total\s+before\s+tax"),
    "cgst": re.compile(r"(?i)\bcgst"),
    "sgst": re.compile(r"(?i)\b(?:s|ut)gst"),
    "igst": re.compile(r"(?i)\bigst"),
    "cess": re.compile(r"(?i)\bcess"),
    "discount": re.compile(r"(?i)discount"),
    "round_off": re.compile(r"(?i)round(?:ing)?[\s\-]*off"),
}
_TOTAL_STRONG = re.compile(
    r"(?i)grand\s+total|amount\s+payable|net\s+payable|invoice\s+total|total\s+amount|total\s+payable"
)
_TOTAL_WEAK = re.compile(r"(?i)\btotal\b")
_NOT_TOTAL = re.compile(
    r"(?i)sub\s*-?\s*total|total\s+tax|before\s+tax|taxable|in\s+words|total\s+(?:qty|quantity|items)"
)


@dataclass
class RuleResult:
    fields: dict[str, Any] = field(default_factory=dict)
    lines: list[dict[str, Any]] = field(default_factory=list)
    gstins: list[str] = field(default_factory=list)
    pans: list[str] = field(default_factory=list)


def _amount_on(line: str) -> Decimal | None:
    """Last amount on a line, skipping rates such as '@ 9%' and numbers glued to words."""
    best: Decimal | None = None
    for m in AMOUNT_RE.finditer(line):
        tail = line[m.end() : m.end() + 2].lstrip()
        if tail.startswith("%") or (m.start() > 0 and line[m.start() - 1].isalpha()):
            continue
        if (v := parse_amount(m.group())) is not None:
            best = v
    return best


def _label_amount(lines: list[str], i: int) -> Decimal | None:
    return _amount_on(lines[i]) or (_amount_on(lines[i + 1]) if i + 1 < len(lines) else None)


def _after(lines: list[str], pattern: re.Pattern[str]) -> str | None:
    for i, ln in enumerate(lines):
        if m := pattern.search(ln):
            rest = ln[m.end() :].strip(" :-\t")
            if rest:
                return rest
            if i + 1 < len(lines):
                return lines[i + 1].strip()
    return None


def _party_gstins(lines: list[str], gstins: list[str]) -> tuple[str | None, str | None]:
    buyer = vendor = None
    in_buyer = 0
    for ln in lines:
        in_buyer = 6 if _BUYER_LABEL.search(ln) else max(0, in_buyer - 1)
        for g in GSTIN_FIND.findall(ln.upper()):
            if in_buyer and buyer is None:
                buyer = g
            elif vendor is None and g != buyer and not _BUYER_LABEL.search(ln):
                vendor = g
    return vendor or next((g for g in gstins if g != buyer), None), buyer


def _numbers(line: str) -> list[tuple[int, int, Decimal]]:
    out = []
    for m in AMOUNT_RE.finditer(line):
        tail = line[m.end() : m.end() + 2].lstrip()
        if (v := parse_amount(m.group())) is not None and not tail.startswith("%"):
            out.append((m.start(), m.end(), v))
    return out


def _line_item(line: str) -> dict[str, Any] | None:
    """A row ends with qty, rate, amount where qty x rate = amount (plus optional tax columns)."""
    if _STOP_LINE.search(line) or len(line) < 8:
        return None
    nums = _numbers(line)[-6:]
    for k in range(len(nums) - 1, 1, -1):
        for j in range(k - 1, 0, -1):
            for i in range(j - 1, -1, -1):
                q, r, a = nums[i][2], nums[j][2], nums[k][2]
                if q > 0 and r > 0 and abs(q * r - a) <= max(Decimal("0.05"), a * Decimal("0.005")):
                    head = line[: nums[i][0]].strip()
                    rest = line[nums[i][1] : nums[j][0]].strip()
                    hsn = re.search(r"\b(\d{4,8})\b\s*$", head)
                    if hsn:
                        head = head[: hsn.start()].strip()
                    desc = re.sub(r"^\s*\d{1,3}[.)]?\s+", "", head).strip(" -|")
                    if not desc:
                        continue
                    pct = re.search(r"(\d+(?:\.\d+)?)\s*%", line[nums[k][1] :])
                    rate = parse_amount(pct.group(1)) if pct else None
                    unit = re.fullmatch(_UNITS, rest.lower()) and rest.lower() or None
                    return {
                        "description": desc[:500],
                        "hsn_sac": hsn.group(1) if hsn else None,
                        "quantity": q,
                        "unit": unit,
                        "unit_price": r,
                        "tax_rate": rate,
                        "amount": a,
                    }
    return None


def extract(text: str) -> RuleResult:
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    res = RuleResult()
    res.gstins = list(dict.fromkeys(GSTIN_FIND.findall(text.upper())))
    res.pans = list(dict.fromkeys(p for p in PAN_FIND.findall(text.upper()) if PAN_RE.match(p)))
    f = res.fields

    for ln in lines[:8]:
        if not _SKIP_VENDOR.search(ln) and len(ln) >= 3 and not ln.replace(",", "").isdigit():
            f["vendor_name"] = ln[:200]
            break
    f["vendor_gstin"], f["buyer_gstin"] = _party_gstins(lines, res.gstins)
    if label := next((i for i, ln in enumerate(lines) if _BUYER_LABEL.search(ln)), None):
        rest = _BUYER_LABEL.sub("", lines[label], count=1).strip(" :-")
        cand = (
            rest
            if len(rest) >= 3
            else next(
                (ln for ln in lines[label + 1 : label + 4] if not _SKIP_VENDOR.search(ln)), None
            )
        )
        if cand and not GSTIN_FIND.fullmatch(cand.upper()):
            f["buyer_name"] = cand[:200]

    if m := _INV_NO.search(text):
        f["invoice_number"] = m.group(1).rstrip(".-")
    due = re.compile(r"(?i)due\s*date|payment\s+due|due\s+on")
    inv_date = re.compile(r"(?i)(?<!due )(?:invoice\s+|bill\s+)?date\s*(?:of\s+issue)?")
    f["due_date"] = parse_date(_after(lines, due))
    f["invoice_date"] = next(
        (
            d
            for ln in lines
            if (m := inv_date.search(ln))
            and not due.search(ln)
            and (d := parse_date(ln[m.end() :]))
        ),
        None,
    ) or next((d for ln in lines if (d := parse_date(ln))), None)
    if pos := _after(lines, re.compile(r"(?i)place\s+of\s+supply\s*[:\-]?")):
        f["place_of_supply"] = pos[:100]

    for name, pat in AMOUNT_LABELS.items():
        for i, ln in enumerate(lines):
            if pat.search(ln) and (v := _label_amount(lines, i)) is not None:
                f.setdefault(name, v)  # first mention wins: later ones repeat it in summaries
    strong = [
        i for i, ln in enumerate(lines) if _TOTAL_STRONG.search(ln) and not _NOT_TOTAL.search(ln)
    ]
    weak = [i for i, ln in enumerate(lines) if _TOTAL_WEAK.search(ln) and not _NOT_TOTAL.search(ln)]
    for i in reversed(strong or weak):
        if (v := _label_amount(lines, i)) is not None:
            f["total"] = v
            break
    res.lines = [item for ln in lines if (item := _line_item(ln))]
    return res


def gstin_ok(value: str | None) -> bool:
    return bool(value) and gstin_problem(value) is None and bool(GSTIN_RE.match(normalize(value)))
