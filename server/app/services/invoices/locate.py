"""Map extracted values back to OCR words: where on the page does each value come from?"""

import re
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from difflib import SequenceMatcher
from typing import Any

from app.services.invoices.parse import parse_amount, parse_date

Word = dict[str, Any]
MAX_WINDOW = 12
MIN_RATIO = 0.82


@dataclass(frozen=True)
class Location:
    page: int
    bbox: tuple[float, float, float, float]
    ocr_confidence: float  # 0-1, mean of the matched words
    key: tuple[int, int, int]  # (page, first word, last word): to avoid reusing a match


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]", "", s.lower())


def _same_line(a: Word, b: Word) -> bool:
    ha: float = a["bbox"][3] - a["bbox"][1]
    dy: float = abs((a["bbox"][1] + a["bbox"][3]) / 2 - (b["bbox"][1] + b["bbox"][3]) / 2)
    return dy <= max(ha, 0.004)


def _window(page: int, words: list[Word], i: int, j: int) -> Location:
    ws = words[i : j + 1]
    box = (
        min(w["bbox"][0] for w in ws),
        min(w["bbox"][1] for w in ws),
        max(w["bbox"][2] for w in ws),
        max(w["bbox"][3] for w in ws),
    )
    conf = sum(float(w.get("confidence", 100)) for w in ws) / len(ws) / 100
    return Location(page, box, round(conf, 3), (page, i, j))


def _candidates(words: list[Word]) -> list[tuple[int, int]]:
    """All (start, end) runs of consecutive words on one line, up to MAX_WINDOW long."""
    out = []
    for i in range(len(words)):
        for j in range(i, min(len(words), i + MAX_WINDOW)):
            if j > i and not _same_line(words[j - 1], words[j]):
                break
            out.append((i, j))
    return out


def locate(
    kind: str,
    value: object,
    pages: list[tuple[int, list[Word]]],
    used: set[tuple[int, int, int]],
    *,
    prefer_last: bool = False,
) -> Location | None:
    """kind: 'text' | 'money' | 'date'. Returns the best unused match, or None."""
    if value is None or value == "":
        return None
    found: list[tuple[float, Location]] = []
    target = _norm(str(value)) if kind == "text" else ""
    for page, words in pages:
        for i, j in _candidates(words):
            chunk = words[i : j + 1]
            joined = " ".join(w["text"] for w in chunk)
            score = 0.0
            if kind == "money" and isinstance(value, Decimal):
                if (
                    j - i <= 2
                    and (a := parse_amount(re.sub(r"[^\d.,()\-−]", "", joined))) is not None
                ):
                    score = 1.0 if a == value or abs(a) == abs(value) and value < 0 else 0.0
            elif kind == "date" and isinstance(value, date):
                if j - i <= 3 and parse_date(joined) == value:
                    score = 1.0
            elif target:
                cand = _norm(joined)
                if cand and abs(len(cand) - len(target)) <= max(2, len(target) // 4):
                    score = 1.0 if cand == target else SequenceMatcher(None, cand, target).ratio()
                    score = score if score >= MIN_RATIO else 0.0
            if score:
                loc = _window(page, words, i, j)
                if loc.key not in used:
                    # prefer exact, then a tight window, then (for totals) the lowest on the page
                    found.append((score - (j - i) * 0.001, loc))
    if not found:
        return None
    best = max(s for s, _ in found)
    top = [loc for s, loc in found if s >= best - 0.0005]
    pick = max(top, key=lambda p: (p.page, p.bbox[1])) if prefer_last else top[0]
    used.add(pick.key)
    return pick
