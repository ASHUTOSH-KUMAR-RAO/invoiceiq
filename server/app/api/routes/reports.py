from datetime import date
from decimal import Decimal
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import AuthContext, get_context, require_role, uuid_or_404
from app.core.errors import AppError
from app.db.session import _sessionmaker, get_session
from app.models import InvoiceStatus, Role
from app.schemas.exports import (
    InvoiceFilters,
    SavedViewIn,
    SavedViewOut,
    TallySettingsIn,
    TallySettingsOut,
    default_tally,
)
from app.schemas.response import envelope
from app.services import audit, reporting
from app.services.analytics import gst, metrics
from app.services.exports import data, tabular, tally

Session = Annotated[AsyncSession, Depends(get_session)]
Ctx = Annotated[AuthContext, Depends(get_context)]
Reviewer = Annotated[AuthContext, Depends(require_role(Role.ADMIN, Role.APPROVER))]
Admin = Annotated[AuthContext, Depends(require_role(Role.ADMIN))]

analytics = APIRouter(prefix="/analytics", tags=["analytics"])
exports = APIRouter(prefix="/exports", tags=["exports"])
views = APIRouter(prefix="/views", tags=["views"])
settings = APIRouter(prefix="/settings", tags=["settings"])

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def invoice_filters(
    status: InvoiceStatus | None = None,
    vendor_id: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    min_amount: Decimal | None = Query(None, ge=0),
    max_amount: Decimal | None = Query(None, ge=0),
    q: str | None = Query(None, max_length=100),
    due: Literal["overdue", "soon"] | None = None,
) -> InvoiceFilters:
    return InvoiceFilters(
        status=status,
        vendor_id=uuid_or_404(vendor_id) if vendor_id else None,
        date_from=date_from,
        date_to=date_to,
        min_amount=min_amount,
        max_amount=max_amount,
        q=q,
        due=due,
    )


Filters = Annotated[InvoiceFilters, Depends(invoice_filters)]


# ───────────────────────── analytics ─────────────────────────
@analytics.get("/overview")
async def overview(
    session: Session, ctx: Ctx, date_from: date | None = None, date_to: date | None = None
) -> dict[str, Any]:
    if date_from and date_to and date_from > date_to:
        raise AppError("The start date is after the end date.", status_code=422, code="bad_range")
    if date_from and date_to and (date_to - date_from).days > metrics.MAX_RANGE_DAYS:
        raise AppError("Pick a range of three years or less.", status_code=422, code="bad_range")
    out = await metrics.overview(session, ctx.org.id, date_from, date_to)
    return envelope(True, "ok", out.model_dump(mode="json"))


@analytics.get("/gst")
async def gst_report(session: Session, ctx: Reviewer, month: str) -> dict[str, Any]:
    rep = await gst.report(session, ctx.org.id, month)
    return envelope(True, "ok", rep.model_dump(mode="json"))


# ───────────────────────── exports ─────────────────────────
def _audit(
    session: AsyncSession,
    ctx: AuthContext,
    kind: str,
    label: str,
    rows: int,
    f: InvoiceFilters | None,
    extra: dict[str, Any] | None = None,
) -> None:
    after: dict[str, Any] = {"rows": rows, **(extra or {})}
    after.update({f"filter.{k}": v for k, v in (f.stored() if f else {}).items()})
    audit.record(
        session,
        org_id=ctx.org.id,
        actor=ctx.user,
        action=f"export.{kind}",
        entity_type="export",
        entity_id=None,
        label=label,
        after=after,
    )


def _name(ctx: AuthContext, stem: str, ext: str) -> str:
    return f"{stem}-{ctx.org.slug}-{date.today().isoformat()}.{ext}"


def _download(body: Any, media: str, filename: str, **headers: str) -> StreamingResponse:
    return StreamingResponse(
        body,
        media_type=media,
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
            **headers,
        },
    )


@exports.get("/invoices.csv")
async def invoices_csv(session: Session, ctx: Reviewer, f: Filters) -> StreamingResponse:
    n = await data.count(session, ctx.org.id, f)
    _audit(session, ctx, "csv", "invoices.csv", n, f)
    await session.commit()

    async def body() -> Any:
        async with (
            _sessionmaker()() as s
        ):  # own session: the request's closes before the stream ends
            async for chunk in tabular.csv_chunks(s, ctx.org.id, f):
                yield chunk

    return _download(body(), "text/csv; charset=utf-8", _name(ctx, "invoices", "csv"))


@exports.get("/invoices.xlsx")
async def invoices_xlsx(session: Session, ctx: Reviewer, f: Filters) -> StreamingResponse:
    n = await data.count(session, ctx.org.id, f)
    _audit(session, ctx, "xlsx", "invoices.xlsx", n, f)
    await session.commit()
    file = await tabular.invoices_xlsx(session, ctx.org.id, ctx.org.name, f)
    return _download(tabular.file_chunks(file), XLSX, _name(ctx, "invoices", "xlsx"))


@exports.get("/tally.xml")
async def tally_xml(session: Session, ctx: Reviewer, f: Filters) -> StreamingResponse:
    await data.count(session, ctx.org.id, f, only=tally.ONLY)
    t = await reporting.get_tally(session, ctx.org.id) or default_tally()
    vouchers, skipped = await tally.load(session, ctx.org.id, f)
    _audit(session, ctx, "tally", "tally.xml", len(vouchers), f, {"skipped": skipped})
    await session.commit()
    chunks = tally.document(vouchers, t)
    return _download(
        (c.encode() for c in chunks),
        "application/xml; charset=utf-8",
        _name(ctx, "tally-vouchers", "xml"),
        **{"X-Exported-Count": str(len(vouchers)), "X-Skipped-Count": str(skipped)},
    )


@exports.get("/gst.xlsx")
async def gst_xlsx(session: Session, ctx: Reviewer, month: str) -> StreamingResponse:
    rep = await gst.report(session, ctx.org.id, month)
    _audit(
        session,
        ctx,
        "gst",
        f"gst-{month}.xlsx",
        rep.totals.count,
        None,
        {"month": month, "excluded": len(rep.excluded)},
    )
    await session.commit()
    return _download(
        tabular.file_chunks(tabular.gst_xlsx(rep, ctx.org.name)),
        XLSX,
        _name(ctx, f"gst-itc-{month}", "xlsx"),
    )


# ───────────────────────── saved views ─────────────────────────
@views.get("")
async def list_views(session: Session, ctx: Ctx) -> dict[str, Any]:
    rows = await reporting.list_views(session, ctx)
    return envelope(True, "ok", [SavedViewOut.of(v).model_dump(mode="json") for v in rows])


@views.post("", status_code=201)
async def create_view(body: SavedViewIn, session: Session, ctx: Ctx) -> dict[str, Any]:
    v = await reporting.create_view(session, ctx, body.name, body.filters)
    return envelope(True, "View saved.", SavedViewOut.of(v).model_dump(mode="json"))


@views.delete("/{view_id}")
async def delete_view(view_id: str, session: Session, ctx: Ctx) -> dict[str, Any]:
    await reporting.delete_view(session, ctx, uuid_or_404(view_id))
    return envelope(True, "View deleted.")


# ───────────────────────── tally settings ─────────────────────────
@settings.get("/tally")
async def get_tally(session: Session, ctx: Reviewer) -> dict[str, Any]:
    row = await reporting.get_tally(session, ctx.org.id)
    return envelope(True, "ok", TallySettingsOut.of(row).model_dump())


@settings.put("/tally")
async def put_tally(body: TallySettingsIn, session: Session, ctx: Admin) -> dict[str, Any]:
    row = await reporting.save_tally(session, ctx, body)
    return envelope(True, "Tally settings saved.", TallySettingsOut.of(row).model_dump())
