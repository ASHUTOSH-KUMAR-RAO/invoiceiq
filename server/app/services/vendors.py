import uuid
from decimal import Decimal
from typing import Any, Literal

from sqlalchemy import Select, case, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import AuthContext
from app.core.errors import AppError
from app.models import Document, Invoice, InvoiceStatus, Vendor
from app.schemas.vendor import VendorOut, VendorPatch
from app.services import audit, tx

Sort = Literal["name", "spend", "recent"]
SPEND = (InvoiceStatus.APPROVED, InvoiceStatus.PAID)  # what has been committed to pay
COUNTED = (InvoiceStatus.EXTRACTING, InvoiceStatus.FAILED)
EDITABLE = ("name", "address", "contact_email", "payment_terms_days")


def _agg(org_id: uuid.UUID) -> tuple[Select[Any], Any, Any]:
    live = (
        select(Invoice.id, Invoice.vendor_id, Invoice.status, Invoice.total, Invoice.invoice_date)
        .join(Document, Document.id == Invoice.id)
        .where(
            Invoice.organization_id == org_id,
            Invoice.status.not_in(COUNTED),
            Document.deleted_at.is_(None),
        )
        .subquery()
    )
    spend = func.coalesce(func.sum(case((live.c.status.in_(SPEND), live.c.total), else_=0)), 0)
    last = func.max(live.c.invoice_date)
    stmt = (
        select(Vendor, func.count(live.c.id), spend, last)
        .outerjoin(live, live.c.vendor_id == Vendor.id)
        .where(Vendor.organization_id == org_id, Vendor.merged_into_id.is_(None))
        .group_by(Vendor.id)
    )
    return stmt, spend, last


def _stats(org_id: uuid.UUID) -> Select[Any]:
    return _agg(org_id)[0]


def _out(v: Vendor, n: int, spend: Decimal, last: Any) -> VendorOut:
    return VendorOut(
        id=v.id,
        name=v.name,
        gstin=v.gstin,
        address=v.address,
        contact_email=v.contact_email,
        payment_terms_days=v.payment_terms_days,
        invoice_count=n,
        total_spend=spend,
        last_invoice_date=last,
        created_at=v.created_at,
    )


async def list_vendors(
    session: AsyncSession, org_id: uuid.UUID, *, q: str | None, sort: Sort, limit: int, offset: int
) -> tuple[list[VendorOut], int]:
    stmt, spend, last = _agg(org_id)
    if q and q.strip():
        esc = q.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        stmt = stmt.where(
            or_(
                Vendor.name.ilike(f"%{esc}%", escape="\\"),
                Vendor.gstin.ilike(f"%{esc}%", escape="\\"),
            )
        )
    total = await session.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    order = {
        "name": (func.lower(Vendor.name),),
        "spend": (spend.desc(), func.lower(Vendor.name)),
        "recent": (last.desc().nulls_last(), func.lower(Vendor.name)),
    }[sort]
    rows = (await session.execute(stmt.order_by(*order).limit(limit).offset(offset))).all()
    return [_out(*r) for r in rows], total


async def _row(session: AsyncSession, org_id: uuid.UUID, vendor_id: uuid.UUID) -> VendorOut:
    row = (await session.execute(_stats(org_id).where(Vendor.id == vendor_id))).first()
    if row is None:
        raise AppError("Vendor not found.", status_code=404, code="not_found")
    return _out(*row)


async def get_vendor(session: AsyncSession, org_id: uuid.UUID, vendor_id: uuid.UUID) -> VendorOut:
    return await _row(session, org_id, vendor_id)


async def _plain(session: AsyncSession, org_id: uuid.UUID, vendor_id: uuid.UUID) -> Vendor:
    v = await session.scalar(
        select(Vendor).where(
            Vendor.id == vendor_id,
            Vendor.organization_id == org_id,
            Vendor.merged_into_id.is_(None),
        )
    )
    if v is None:
        raise AppError("Vendor not found.", status_code=404, code="not_found")
    return v


async def update_vendor(
    session: AsyncSession, ctx: AuthContext, vendor_id: uuid.UUID, body: VendorPatch
) -> VendorOut:
    v = await _plain(session, ctx.org.id, vendor_id)
    before = {k: getattr(v, k) for k in EDITABLE}
    for k in body.model_fields_set & set(EDITABLE):
        value = getattr(body, k)
        if k == "name" and value is None:
            raise AppError("A vendor needs a name.", status_code=422, code="name_required")
        setattr(v, k, value)
    audit.record(
        session,
        org_id=ctx.org.id,
        actor=ctx.user,
        action="vendor.updated",
        entity_type="vendor",
        entity_id=v.id,
        label=v.name,
        before=before,
        after={k: getattr(v, k) for k in EDITABLE},
    )
    await tx.commit(session)
    return await _row(session, ctx.org.id, vendor_id)


async def merge(
    session: AsyncSession, ctx: AuthContext, source_id: uuid.UUID, target_id: uuid.UUID
) -> VendorOut:
    if source_id == target_id:
        raise AppError(
            "Pick a different vendor to merge into.", status_code=422, code="same_vendor"
        )
    # Lock in a fixed order so two merges that cross can't deadlock.
    first, second = sorted((source_id, target_id))
    await _plain(session, ctx.org.id, first)
    await _plain(session, ctx.org.id, second)
    source = await _plain(session, ctx.org.id, source_id)
    target = await _plain(session, ctx.org.id, target_id)
    moved = (
        await session.scalar(
            select(func.count()).select_from(Invoice).where(Invoice.vendor_id == source.id)
        )
    ) or 0
    await session.execute(
        update(Invoice).where(Invoice.vendor_id == source.id).values(vendor_id=target.id)
    )
    await session.execute(
        update(Vendor).where(Vendor.merged_into_id == source.id).values(merged_into_id=target.id)
    )
    source.merged_into_id = target.id
    audit.record(
        session,
        org_id=ctx.org.id,
        actor=ctx.user,
        action="vendor.merged",
        entity_type="vendor",
        entity_id=source.id,
        label=source.name,
        before={"merged_into": None, "invoices_moved": None},
        after={"merged_into": target.name, "invoices_moved": moved},
    )
    await tx.commit(session)
    return await _row(session, ctx.org.id, target_id)
