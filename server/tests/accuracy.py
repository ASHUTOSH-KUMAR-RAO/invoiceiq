"""Field accuracy on the generated sample invoices.

uv run python -m tests.accuracy   # rules, plus Groq when GROQ_API_KEY is set
"""

import asyncio
from collections import defaultdict
from datetime import date
from decimal import Decimal
from typing import Any

from app.core.config import get_settings
from app.services.invoices import rules
from app.services.invoices.llm import LlmUnavailable, extract_with_llm
from app.services.invoices.schema import LlmInvoice
from tests.invoice_samples import all_samples

FIELDS = (
    "vendor_name",
    "vendor_gstin",
    "buyer_name",
    "buyer_gstin",
    "invoice_number",
    "invoice_date",
    "due_date",
    "place_of_supply",
    "subtotal",
    "cgst",
    "sgst",
    "igst",
    "discount",
    "round_off",
    "total",
)


def norm(v: Any) -> str | None:
    if v is None or v == "":
        return None
    if isinstance(v, Decimal):
        return f"{v:.2f}"
    if isinstance(v, date):
        return v.isoformat()
    return str(v).strip().lower()


def report(title: str, results: dict[str, list[bool]], lines: list[bool]) -> None:
    allv = [x for v in results.values() for x in v]
    print(f"\n{title}: {sum(allv)}/{len(allv)} header fields = {100 * sum(allv) / len(allv):.1f}%")
    for f, v in results.items():
        print(f"  {f:16s} {sum(v)}/{len(v)}")
    print(f"  line items       {sum(lines)}/{len(lines)} rows (description, qty, rate, amount)")


def score(
    extract: dict[str, Any], sample: Any, res: dict[str, list[bool]], lines: list[bool]
) -> None:
    for f in FIELDS:
        res[f].append(norm(extract.get(f)) == norm(sample.expected.get(f)))
    got = extract.get("line_items", [])
    for i, want in enumerate(sample.items):
        have = got[i] if i < len(got) else {}
        lines.append(
            norm(have.get("quantity")) == norm(Decimal(want["quantity"]))
            and norm(have.get("unit_price")) == norm(Decimal(want["unit_price"]))
            and norm(have.get("amount"))
            == norm(Decimal(want["quantity"]) * Decimal(want["unit_price"]))
        )


async def main() -> None:
    s = get_settings()
    samples = all_samples()
    res: dict[str, list[bool]] = defaultdict(list)
    lines: list[bool] = []
    for sm in samples:
        r = rules.extract(sm.text)
        score({**r.fields, "line_items": r.lines}, sm, res, lines)
    report(f"Rule-based extractor ({len(samples)} invoices)", res, lines)
    if not s.groq_api_key:
        print("\nGROQ_API_KEY is not set: the AI path was not measured.")
        return
    res, lines = defaultdict(list), []
    for sm in samples:
        try:
            out: LlmInvoice = await extract_with_llm(sm.text, s)
        except LlmUnavailable as exc:
            print(f"  {sm.name}: model unavailable ({exc.reason})")
            continue
        score(out.model_dump(), sm, res, lines)
    if res:
        report(f"Groq {s.groq_model}", res, lines)


if __name__ == "__main__":
    asyncio.run(main())
