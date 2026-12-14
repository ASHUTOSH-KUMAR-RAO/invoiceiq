"""Saved views and Tally ledger settings."""

import uuid

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import AuthContext
from app.core.errors import AppError
from app.models import SavedView, TallySettings
from app.schemas.exports import InvoiceFilters, TallySettingsIn
from app.services import audit

MAX_VIEWS = 20


async def list_views(s: AsyncSession, ctx: AuthContext) -> list[SavedView]:
    return list(
        await s.scalars(
            select(SavedView)
            .where(SavedView.organization_id == ctx.org.id, SavedView.user_id == ctx.user.id)
            .order_by(func.lower(SavedView.name))
        )
    )


async def create_view(
    s: AsyncSession, ctx: AuthContext, name: str, filters: InvoiceFilters
) -> SavedView:
    have = await s.scalar(
        select(func.count())
        .select_from(SavedView)
        .where(SavedView.organization_id == ctx.org.id, SavedView.user_id == ctx.user.id)
    )
    if (have or 0) >= MAX_VIEWS:
        raise AppError(
            f"You can keep up to {MAX_VIEWS} saved views. Delete one first.",
            status_code=409,
            code="too_many_views",
        )
    view = SavedView(
        id=uuid.uuid4(),
        organization_id=ctx.org.id,
        user_id=ctx.user.id,
        name=name,
        filters=filters.stored(),
    )
    s.add(view)
    try:
        await s.commit()
    except IntegrityError:
        await s.rollback()
        raise AppError(
            "You already have a view with that name.", status_code=409, code="view_exists"
        ) from None
    return view


async def delete_view(s: AsyncSession, ctx: AuthContext, view_id: uuid.UUID) -> None:
    view = await s.scalar(
        select(SavedView).where(
            SavedView.id == view_id,
            SavedView.organization_id == ctx.org.id,
            SavedView.user_id == ctx.user.id,
        )
    )
    if view is None:
        raise AppError("Saved view not found.", status_code=404, code="not_found")
    await s.delete(view)
    await s.commit()


async def get_tally(s: AsyncSession, org_id: uuid.UUID) -> TallySettings | None:
    return await s.get(TallySettings, org_id)


async def save_tally(s: AsyncSession, ctx: AuthContext, body: TallySettingsIn) -> TallySettings:
    row = await s.get(TallySettings, ctx.org.id)
    before = {} if row is None else body.model_validate(row, from_attributes=True).model_dump()
    if row is None:
        row = TallySettings(organization_id=ctx.org.id)
        s.add(row)
    for k, v in body.model_dump().items():
        setattr(row, k, v)
    audit.record(
        s,
        org_id=ctx.org.id,
        actor=ctx.user,
        action="settings.tally_updated",
        entity_type="settings",
        entity_id=ctx.org.id,
        label="Tally ledgers",
        before=before,
        after=body.model_dump(),
    )
    await s.commit()
    return row
