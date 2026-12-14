"""Dashboard numbers. Every figure is a SQL aggregation scoped to one organization (soft-deleted
documents excluded); money stays Decimal end to end.

Definitions (also in docs/phase6.md):
- An invoice's date is its invoice date, or the day it was uploaded (IST) when it has none.
- Range-bound: processed, spend, spend over time, vendors, funnel, cycle times, AI quality, issues.
- Live positions (ignore the range): pending approval, overdue, paid this month, upcoming payments.
- Spend = APPROVED + PAID. "Processed" = extraction finished (not EXTRACTING / FAILED).
"""

import uuid
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import ColumnElement, Select, and_, distinct, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    Document,
    ExtractionSource,
    FieldCorrection,
    Invoice,
    InvoiceEvent,
    InvoiceStatus,
    ValidationIssue,
    Vendor,
)
from app.schemas.analytics import (
    AiQuality,
    Cycle,
    Duplicates,
    FieldCount,
    IssueCount,
    MonthPoint,
    Overview,
    StatusPoint,
    Totals,
    VendorSpend,
    WeekPoint,
)
from app.schemas.invoice import _NO_DUE
from app.services.analytics import cache
from app.services.invoices.review import today_ist
from app.services.invoices.schema import HEADER_FIELDS

S = InvoiceStatus
ZERO = Decimal("0.00")
SPEND = (S.APPROVED, S.PAID)
UNPROCESSED = (S.EXTRACTING, S.FAILED)
FUNNEL = (
    S.NEEDS_REVIEW,
    S.READY_FOR_APPROVAL,
    S.PENDING_APPROVAL,
    S.APPROVED,
    S.PAID,
    S.ON_HOLD,
    S.REJECTED,
    S.FAILED,
)
DUPLICATE_CODES = ("DUPLICATE_INVOICE", "POSSIBLE_DUPLICATE")
MAX_RANGE_DAYS = 1100
UPCOMING_DAYS = 30
TOP_VENDORS = 10

INVOICE_DAY = func.coalesce(
    Invoice.invoice_date, func.date(func.timezone("Asia/Kolkata", Invoice.created_at))
)


def _live(org_id: uuid.UUID, *where: ColumnElement[bool]) -> Any:
    """Base filter shared by every query: this organization, not deleted."""
    return and_(Invoice.organization_id == org_id, Document.deleted_at.is_(None), *where)


def _in_range(org_id: uuid.UUID, lo: date, hi: date, *where: ColumnElement[bool]) -> Any:
    return _live(org_id, INVOICE_DAY >= lo, INVOICE_DAY <= hi, *where)


def _money(v: Any) -> Decimal:
    return Decimal(v).quantize(ZERO) if v is not None else ZERO


def _from(*cols: Any) -> Select[Any]:
    return select(*cols).select_from(Invoice).join(Document, Document.id == Invoice.id)


def months_between(lo: date, hi: date) -> list[str]:
    out, y, m = [], lo.year, lo.month
    while (y, m) <= (hi.year, hi.month):
        out.append(f"{y:04d}-{m:02d}")
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return out


async def _totals(s: AsyncSession, org: uuid.UUID, lo: date, hi: date) -> Totals:
    days = (hi - lo).days + 1
    prev_hi = lo - timedelta(days=1)
    prev_lo = prev_hi - timedelta(days=days - 1)
    today = today_ist()

    async def period(a: date, b: date) -> tuple[int, Decimal]:
        row = (
            await s.execute(
                _from(
                    func.count().filter(Invoice.status.not_in(UNPROCESSED)),
                    func.coalesce(func.sum(Invoice.total).filter(Invoice.status.in_(SPEND)), 0),
                ).where(_in_range(org, a, b))
            )
        ).one()
        return int(row[0]), _money(row[1])

    processed, spend = await period(lo, hi)
    processed_prev, spend_prev = await period(prev_lo, prev_hi)
    pending = (
        await s.execute(
            _from(func.count(), func.coalesce(func.sum(Invoice.total), 0)).where(
                _live(org, Invoice.status == S.PENDING_APPROVAL)
            )
        )
    ).one()
    overdue = (
        await s.execute(
            _from(func.count(), func.coalesce(func.sum(Invoice.total), 0)).where(
                _live(org, Invoice.status.not_in(_NO_DUE), Invoice.due_date < today)
            )
        )
    ).one()
    paid = (
        await s.execute(
            _from(func.count(), func.coalesce(func.sum(Invoice.total), 0)).where(
                _live(
                    org,
                    Invoice.status == S.PAID,
                    Invoice.paid_on >= today.replace(day=1),
                    Invoice.paid_on <= today,
                )
            )
        )
    ).one()
    return Totals(
        processed=processed,
        processed_prev=processed_prev,
        spend=spend,
        spend_prev=spend_prev,
        pending_amount=_money(pending[1]),
        pending_count=int(pending[0]),
        overdue_amount=_money(overdue[1]),
        overdue_count=int(overdue[0]),
        paid_this_month=_money(paid[1]),
        paid_this_month_count=int(paid[0]),
    )


async def _spend_over_time(s: AsyncSession, org: uuid.UUID, lo: date, hi: date) -> list[MonthPoint]:
    month = func.to_char(func.date_trunc("month", INVOICE_DAY), "YYYY-MM")
    rows = (
        await s.execute(
            _from(month, func.sum(Invoice.total), func.count())
            .where(_in_range(org, lo, hi, Invoice.status.in_(SPEND)))
            .group_by(month)
        )
    ).all()
    found = {r[0]: (_money(r[1]), int(r[2])) for r in rows}
    return [
        MonthPoint(month=m, amount=found.get(m, (ZERO, 0))[0], count=found.get(m, (ZERO, 0))[1])
        for m in months_between(lo, hi)
    ]


async def _top_vendors(s: AsyncSession, org: uuid.UUID, lo: date, hi: date) -> list[VendorSpend]:
    name = func.coalesce(Vendor.name, Invoice.vendor_name, "Unknown vendor")
    total = func.sum(Invoice.total)
    rows = (
        await s.execute(
            _from(Invoice.vendor_id, name, total, func.count())
            .outerjoin(Vendor, Vendor.id == Invoice.vendor_id)
            .where(_in_range(org, lo, hi, Invoice.status.in_(SPEND)))
            .group_by(Invoice.vendor_id, name)
            .order_by(total.desc().nulls_last(), name)
            .limit(2000)
        )
    ).all()
    top = [
        VendorSpend(
            vendor_id=str(r[0]) if r[0] else None, name=r[1], amount=_money(r[2]), count=int(r[3])
        )
        for r in rows[:TOP_VENDORS]
    ]
    rest = rows[TOP_VENDORS:]
    if rest:
        top.append(
            VendorSpend(
                vendor_id=None,
                name=f"Others ({len(rest)})",
                amount=sum((_money(r[2]) for r in rest), ZERO),
                count=sum(int(r[3]) for r in rest),
            )
        )
    return top


async def _funnel(s: AsyncSession, org: uuid.UUID, lo: date, hi: date) -> list[StatusPoint]:
    rows = (
        await s.execute(
            _from(Invoice.status, func.count(), func.coalesce(func.sum(Invoice.total), 0))
            .where(_in_range(org, lo, hi))
            .group_by(Invoice.status)
        )
    ).all()
    found = {r[0]: (int(r[1]), _money(r[2])) for r in rows}
    return [
        StatusPoint(
            status=st.value, count=found.get(st, (0, ZERO))[0], amount=found.get(st, (0, ZERO))[1]
        )
        for st in FUNNEL
    ]


async def _upcoming(s: AsyncSession, org: uuid.UUID) -> list[WeekPoint]:
    today = today_ist()
    last = today + timedelta(days=UPCOMING_DAYS - 1)
    rows = (
        await s.execute(
            _from(Invoice.due_date, Invoice.status, func.sum(Invoice.total), func.count())
            .where(
                _live(
                    org,
                    Invoice.status.in_((S.APPROVED, S.PENDING_APPROVAL)),
                    Invoice.due_date >= today,
                    Invoice.due_date <= last,
                )
            )
            .group_by(Invoice.due_date, Invoice.status)
        )
    ).all()
    weeks = [
        {
            "start": today + timedelta(days=7 * i),
            "end": min(today + timedelta(days=7 * i + 6), last),
            "approved": ZERO,
            "pending": ZERO,
            "count": 0,
        }
        for i in range(-(-UPCOMING_DAYS // 7))
    ]
    for due, status, amount, n in rows:
        w = weeks[(due - today).days // 7]
        key = "approved" if status == S.APPROVED else "pending"
        w[key] = w[key] + _money(amount)
        w["count"] = w["count"] + int(n)
    return [WeekPoint(**w) for w in weeks]


async def _cycles(s: AsyncSession, org: uuid.UUID, lo: date, hi: date) -> tuple[Cycle, Cycle]:
    def at(action: str) -> Any:
        return func.max(InvoiceEvent.created_at).filter(InvoiceEvent.action == action)

    ev = (
        select(
            InvoiceEvent.invoice_id.label("invoice_id"),
            at("submit").label("submitted"),
            at("approve").label("approved"),
            at("pay").label("paid"),
        )
        .group_by(InvoiceEvent.invoice_id)
        .subquery()
    )

    async def stats(start: Any, end: Any) -> Cycle:
        secs = func.extract("epoch", end - start)
        row = (
            await s.execute(
                _from(
                    func.count(),
                    func.percentile_cont(0.5).within_group(secs),
                    func.percentile_cont(0.9).within_group(secs),
                )
                .join(ev, ev.c.invoice_id == Invoice.id)
                .where(
                    _in_range(org, lo, hi, end >= start, Invoice.status.in_((S.APPROVED, S.PAID)))
                )
            )
        ).one()
        n = int(row[0])
        return Cycle(
            sample=n,
            median_hours=round(float(row[1]) / 3600, 2) if n else None,
            p90_hours=round(float(row[2]) / 3600, 2) if n else None,
        )

    return await stats(ev.c.submitted, ev.c.approved), await stats(ev.c.approved, ev.c.paid)


async def _ai_quality(s: AsyncSession, org: uuid.UUID, lo: date, hi: date) -> AiQuality:
    scope = _in_range(org, lo, hi, Invoice.extraction_source.is_not(None))
    row = (
        await s.execute(
            _from(
                func.count(),
                func.count().filter(Invoice.extraction_source == ExtractionSource.AI),
                func.count().filter(Invoice.extraction_source == ExtractionSource.RULES),
                func.count().filter(Invoice.fallback_reason.is_not(None)),
            ).where(scope)
        )
    ).one()
    extracted = int(row[0])
    fixed = (
        select(FieldCorrection.invoice_id, FieldCorrection.field)
        .join(Invoice, Invoice.id == FieldCorrection.invoice_id)
        .join(Document, Document.id == Invoice.id)
        .where(scope, FieldCorrection.field.in_(HEADER_FIELDS))
        .distinct()
        .subquery()
    )
    by_field = (
        await s.execute(
            select(fixed.c.field, func.count())
            .group_by(fixed.c.field)
            .order_by(func.count().desc(), fixed.c.field)
            .limit(5)
        )
    ).all()
    corrected = await s.scalar(select(func.count()).select_from(fixed)) or 0
    pct = round(100 * (1 - corrected / (extracted * len(HEADER_FIELDS))), 1) if extracted else None
    return AiQuality(
        extracted=extracted,
        auto_extracted_pct=pct,
        ai_count=int(row[1]),
        rules_count=int(row[2]),
        fallback_count=int(row[3]),
        most_corrected=[FieldCount(field=r[0], count=int(r[1])) for r in by_field],
    )


async def _validation(
    s: AsyncSession, org: uuid.UUID, lo: date, hi: date
) -> tuple[list[IssueCount], Duplicates]:
    scope = _in_range(org, lo, hi)
    rows = (
        await s.execute(
            _from(
                ValidationIssue.code,
                ValidationIssue.severity,
                func.count(distinct(ValidationIssue.invoice_id)),
            )
            .join(ValidationIssue, ValidationIssue.invoice_id == Invoice.id)
            .where(scope, ValidationIssue.severity != "INFO")
            .group_by(ValidationIssue.code, ValidationIssue.severity)
            .order_by(func.count(distinct(ValidationIssue.invoice_id)).desc(), ValidationIssue.code)
            .limit(8)
        )
    ).all()
    flagged = (
        select(ValidationIssue.invoice_id)
        .where(ValidationIssue.code.in_(DUPLICATE_CODES))
        .distinct()
        .scalar_subquery()
    )
    d = (
        await s.execute(
            _from(
                func.count(),
                func.coalesce(func.sum(Invoice.total), 0),
                func.coalesce(func.sum(Invoice.total).filter(Invoice.status == S.REJECTED), 0),
            ).where(scope, Invoice.id.in_(flagged))
        )
    ).one()
    return (
        [IssueCount(code=r[0], severity=r[1].value, count=int(r[2])) for r in rows],
        Duplicates(caught=int(d[0]), caught_amount=_money(d[1]), saved_amount=_money(d[2])),
    )


async def overview(s: AsyncSession, org: uuid.UUID, lo: date | None, hi: date | None) -> Overview:
    today = today_ist()
    hi = hi or today
    lo = lo or (hi.replace(day=1) - timedelta(days=150)).replace(day=1)  # ~6 calendar months
    key = f"overview:{lo}:{hi}:{today}"
    if (hit := cache.get(org, key)) is not None:
        return hit  # type: ignore[no-any-return]
    gen = cache.generation()
    approval, pay = await _cycles(s, org, lo, hi)
    issues, dups = await _validation(s, org, lo, hi)
    out = Overview(
        date_from=lo,
        date_to=hi,
        totals=await _totals(s, org, lo, hi),
        spend_over_time=await _spend_over_time(s, org, lo, hi),
        top_vendors=await _top_vendors(s, org, lo, hi),
        funnel=await _funnel(s, org, lo, hi),
        upcoming=await _upcoming(s, org),
        approval_cycle=approval,
        time_to_pay=pay,
        ai_quality=await _ai_quality(s, org, lo, hi),
        issues=issues,
        duplicates=dups,
    )
    cache.put(org, key, out, gen)
    return out
