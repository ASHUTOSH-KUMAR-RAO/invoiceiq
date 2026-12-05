"""Indian GST identifiers: GSTIN format + official mod-36 checksum, state codes, PAN."""

import re
from decimal import Decimal

CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
GSTIN_RE = re.compile(r"^(\d{2})([A-Z]{5}\d{4}[A-Z])([1-9A-Z])Z([0-9A-Z])$")
PAN_RE = re.compile(r"^[A-Z]{5}\d{4}[A-Z]$")
GST_SLABS = (
    Decimal(0),
    Decimal("0.25"),
    Decimal(3),
    Decimal(5),
    Decimal(12),
    Decimal(18),
    Decimal(28),
)

STATES: dict[str, str] = {
    "01": "Jammu and Kashmir",
    "02": "Himachal Pradesh",
    "03": "Punjab",
    "04": "Chandigarh",
    "05": "Uttarakhand",
    "06": "Haryana",
    "07": "Delhi",
    "08": "Rajasthan",
    "09": "Uttar Pradesh",
    "10": "Bihar",
    "11": "Sikkim",
    "12": "Arunachal Pradesh",
    "13": "Nagaland",
    "14": "Manipur",
    "15": "Mizoram",
    "16": "Tripura",
    "17": "Meghalaya",
    "18": "Assam",
    "19": "West Bengal",
    "20": "Jharkhand",
    "21": "Odisha",
    "22": "Chhattisgarh",
    "23": "Madhya Pradesh",
    "24": "Gujarat",
    "26": "Dadra and Nagar Haveli and Daman and Diu",
    "27": "Maharashtra",
    "28": "Andhra Pradesh (old)",
    "29": "Karnataka",
    "30": "Goa",
    "31": "Lakshadweep",
    "32": "Kerala",
    "33": "Tamil Nadu",
    "34": "Puducherry",
    "35": "Andaman and Nicobar Islands",
    "36": "Telangana",
    "37": "Andhra Pradesh",
    "38": "Ladakh",
    "97": "Other Territory",
    "99": "Centre Jurisdiction",
}
_BY_NAME = {re.sub(r"[^a-z]", "", n.lower()): c for c, n in STATES.items()}
_BY_NAME["orissa"] = "21"
_BY_NAME["andhrapradesh"] = "37"
_BY_NAME["delhi"] = _BY_NAME["newdelhi"] = "07"
_BY_NAME["jammuandkashmir"] = _BY_NAME["jk"] = "01"


def checksum_char(first14: str) -> str:
    """Official algorithm: alternate weights 1,2 over the 14 chars, fold each product in base 36."""
    total = 0
    for i, ch in enumerate(first14):
        product = CHARS.index(ch) * (1 if i % 2 == 0 else 2)
        total += product // 36 + product % 36
    return CHARS[(36 - total % 36) % 36]


def normalize(value: str | None) -> str:
    return re.sub(r"\s+", "", value or "").upper()


def gstin_problem(gstin: str | None) -> str | None:
    """None when valid, else a short machine code: format | state | checksum."""
    g = normalize(gstin)
    if not GSTIN_RE.match(g):
        return "format"
    if g[:2] not in STATES:
        return "state"
    if checksum_char(g[:14]) != g[14]:
        return "checksum"
    return None


def pan_of(gstin: str | None) -> str | None:
    g = normalize(gstin)
    return g[2:12] if GSTIN_RE.match(g) and PAN_RE.match(g[2:12]) else None


def state_code(text: str | None) -> str | None:
    """'27', '27-Maharashtra' or 'Maharashtra' -> '27'."""
    if not text:
        return None
    m = re.match(r"\s*(\d{2})\b", text)
    if m and m.group(1) in STATES:
        return m.group(1)
    key = re.sub(r"[^a-z]", "", re.sub(r"\(.*?\)", "", text.lower()))
    return _BY_NAME.get(key)
