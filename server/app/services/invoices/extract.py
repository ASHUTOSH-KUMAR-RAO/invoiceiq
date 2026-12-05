"""The extraction step of the pipeline: OCR text -> fields -> locations -> confidence -> validation.

`run_extraction` never raises: any failure marks the invoice FAILED (with a Re-extract button) and
leaves the uploaded document, its OCR text and its previews untouched.
"""

import logging
import uuid
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.config import Settings, get_settings
from app.db.session import _sessionmaker
from app.models import (
    Document,
    DocumentPage,
    ExtractionCache,
    ExtractionSource,
    Invoice,
    InvoiceLineItem,
    InvoiceStatus,
)
from app.schemas.invoice import InvoiceOut
from app.services.documents.events import hub
from app.services.invoices import gst, rules
from app.services.invoices.confidence import Signals, combine
from app.services.invoices.llm import (
    PROMPT_VERSION,
    LlmUnavailable,
    extract_with_llm,
    org_limiter,
)
from app.services.invoices.locate import Location, locate
from app.services.invoices.parse import money
from app.services.invoices.review import D3, D4, ensure_vendor, revalidate, snapshot
from app.services.invoices.schema import (
    DATE_FIELDS,
    MONEY_FIELDS,
    TEXT_FIELDS,
    LlmInvoice,
)

log = logging.getLogger("app.extract")
RULES_BASELINE = 0.55
AI_DEFAULT = 0.7
FAILED_MESSAGE = "We couldn't extract fields from this invoice. You can try again."


def publish(inv: Invoice) -> None:
    hub.publish(
        inv.organization_id,
        {"type": "invoice", "invoice": InvoiceOut.of(inv).model_dump(mode="json")},
    )


async def announce(session: AsyncSession, inv: Invoice) -> None:
    """Publish after a commit: reload first, since commit expired the row and its relations."""
    await session.refresh(inv)
    publish(inv)


def cache_key(sha256: str, model: str) -> str:
    return f"{sha256}:{model}:{PROMPT_VERSION}"


def _from_rules(text: str) -> tuple[LlmInvoice, rules.RuleResult]:
    r = rules.extract(text)
    data: dict[str, Any] = {k: v for k, v in r.fields.items() if v is not None}
    data["line_items"] = r.lines
    return LlmInvoice.model_validate(data), r


def _same(a: object, b: object) -> bool:
    if isinstance(a, str) and isinstance(b, str):
        return gst.normalize(a).lower() == gst.normalize(b).lower()
    return a == b


def _rules_signal(field: str, value: object, hint: rules.RuleResult, ai: bool) -> float:
    if field.endswith("gstin"):
        return 1.0 if gst.gstin_problem(str(value)) is None else 0.0
    mine = hint.fields.get(field)
    if not ai or mine is None:
        return 0.5
    return 1.0 if _same(value, mine) else 0.0


def _kind(field: str) -> str:
    return "money" if field in MONEY_FIELDS else "date" if field in DATE_FIELDS else "text"


def _field_meta(
    result: LlmInvoice,
    hint: rules.RuleResult,
    ai: bool,
    pages: list[tuple[int, list[dict[str, Any]]]],
) -> dict[str, Any]:
    meta: dict[str, Any] = {}
    used: set[tuple[int, int, int]] = set()
    order = [
        *TEXT_FIELDS,
        *DATE_FIELDS,
        "subtotal",
        "cgst",
        "sgst",
        "igst",
        "cess",
        "discount",
        "round_off",
        "total",
    ]
    for field in order:
        value = getattr(result, field)
        if value is None or value == "":
            continue
        loc: Location | None = locate(
            _kind(field),
            gst.normalize(value) if field.endswith("gstin") else value,
            pages,
            used,
            prefer_last=field == "total",
        )
        model = result.confidence.get(field, AI_DEFAULT) if ai else RULES_BASELINE
        meta[field] = {
            "confidence": combine(
                Signals(
                    model,
                    loc.ocr_confidence if loc else None,
                    _rules_signal(field, value, hint, ai),
                )
            ),
            "page": loc.page if loc else None,
            "bbox": list(loc.bbox) if loc else None,
            "source": "AI" if ai else "RULES",
        }
    return meta


def apply(inv: Invoice, r: LlmInvoice) -> None:
    for f in TEXT_FIELDS:
        v = getattr(r, f)
        if f.endswith("gstin") and v:
            v = gst.normalize(v)[:15]
        setattr(inv, f, v)
    inv.invoice_date, inv.due_date, inv.currency = r.invoice_date, r.due_date, r.currency
    for f in MONEY_FIELDS:
        setattr(inv, f, money(getattr(r, f)))
    inv.line_items = [
        InvoiceLineItem(
            position=i,
            description=li.description,
            hsn_sac=li.hsn_sac,
            unit=li.unit,
            quantity=li.quantity.quantize(D3) if li.quantity is not None else None,
            unit_price=li.unit_price.quantize(D4) if li.unit_price is not None else None,
            tax_rate=li.tax_rate if li.tax_rate is not None and 0 <= li.tax_rate <= 100 else None,
            amount=money(li.amount),
        )
        for i, li in enumerate(r.line_items)
    ]


async def _progress(maker: async_sessionmaker[AsyncSession], doc_id: uuid.UUID, stage: str) -> None:
    async with maker() as s:
        inv = await s.get(Invoice, doc_id)
        if inv is not None:
            inv.stage = stage
            await s.commit()
            await announce(s, inv)


async def _choose(
    s: Settings,
    session: AsyncSession,
    org_id: uuid.UUID,
    sha: str,
    text: str,
    force: bool,
    client: httpx.AsyncClient | None,
) -> tuple[LlmInvoice | None, str | None]:
    """(model result, None) or (None, why the rules fallback is used)."""
    if not s.groq_api_key:
        return None, "no_api_key"
    key = cache_key(sha, s.groq_model)
    if not force:
        hit = await session.get(ExtractionCache, (org_id, key))
        if hit is not None:
            try:
                return LlmInvoice.model_validate(hit.payload), None
            except ValueError:
                pass  # stale or corrupt entry: ask the model again
    if not org_limiter.allow(org_id, s.ai_org_per_minute):
        return None, "org_rate_limit"
    try:
        result = await extract_with_llm(text, s, client=client)
    except LlmUnavailable as exc:
        return None, exc.reason
    payload = result.model_dump(mode="json")
    existing = await session.get(ExtractionCache, (org_id, key))
    if existing is None:
        session.add(ExtractionCache(organization_id=org_id, cache_key=key, payload=payload))
    else:
        existing.payload = payload
    await session.flush()
    return result, None


async def run_extraction(
    doc_id: uuid.UUID,
    *,
    force: bool = False,
    settings: Settings | None = None,
    maker: async_sessionmaker[AsyncSession] | None = None,
    client: httpx.AsyncClient | None = None,
) -> None:
    s = settings or get_settings()
    maker = maker or _sessionmaker()
    try:
        await _run(s, maker, doc_id, force, client)
    except Exception as exc:  # AI trouble must never break upload, OCR or viewing
        log.exception(
            "extraction failed", extra={"document_id": str(doc_id), "error": type(exc).__name__}
        )
        try:
            async with maker() as session:
                inv = await session.get(Invoice, doc_id)
                if inv is not None:
                    inv.status, inv.stage, inv.error_message = (
                        InvoiceStatus.FAILED,
                        None,
                        FAILED_MESSAGE,
                    )
                    await session.commit()
                    await announce(session, inv)
        except Exception:
            log.exception("could not record extraction failure")


async def _run(
    s: Settings,
    maker: async_sessionmaker[AsyncSession],
    doc_id: uuid.UUID,
    force: bool,
    client: httpx.AsyncClient | None,
) -> None:
    async with maker() as session:
        doc = await session.get(Document, doc_id)
        if doc is None or doc.deleted_at is not None:
            return
        org_id, sha = doc.organization_id, doc.sha256
        pages = (
            (
                await session.execute(
                    select(DocumentPage)
                    .where(DocumentPage.document_id == doc_id)
                    .order_by(DocumentPage.page_number)
                )
            )
            .scalars()
            .all()
        )
        text = "\n".join(p.text for p in pages)
        word_pages = [(p.page_number, list(p.words)) for p in pages]
        inv = await session.get(Invoice, doc_id)
        if inv is None:
            inv = Invoice(id=doc_id, organization_id=org_id)
            session.add(inv)
        inv.status, inv.stage, inv.error_message = (
            InvoiceStatus.EXTRACTING,
            "Extracting fields",
            None,
        )
        inv.reviewed_by = inv.reviewed_at = None
        await session.commit()
        await announce(session, inv)

    async with maker() as session:
        result, why = await _choose(s, session, org_id, sha, text, force, client)
        await session.commit()
    hint = rules.extract(text)
    ai = result is not None
    if result is None:
        result, _ = _from_rules(text)

    await _progress(maker, doc_id, "Validating")
    async with maker() as session:
        inv = await session.get(Invoice, doc_id)
        if inv is None:
            return
        apply(inv, result)
        inv.field_meta = _field_meta(result, hint, ai, word_pages)
        inv.extraction_source = ExtractionSource.AI if ai else ExtractionSource.RULES
        inv.fallback_reason = None if ai else why
        inv.model = s.groq_model if ai else None
        inv.prompt_version = PROMPT_VERSION if ai else None
        inv.vendor_id = await ensure_vendor(session, org_id, inv.vendor_name, inv.vendor_gstin)
        inv.ai_snapshot = snapshot(inv)
        await revalidate(session, inv, s.low_confidence)
        await session.commit()
        await announce(session, inv)
