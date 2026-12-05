from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import AuthContext, get_context, require_role, uuid_or_404
from app.db.session import get_session
from app.models import Role
from app.schemas.response import envelope
from app.schemas.vendor import MergeIn, VendorPatch
from app.services import vendors as service

router = APIRouter(prefix="/vendors", tags=["vendors"])
Session = Annotated[AsyncSession, Depends(get_session)]
Ctx = Annotated[AuthContext, Depends(get_context)]
Editor = Annotated[AuthContext, Depends(require_role(Role.ADMIN, Role.APPROVER))]
Admin = Annotated[AuthContext, Depends(require_role(Role.ADMIN))]


@router.get("")
async def list_vendors(
    session: Session,
    ctx: Ctx,
    q: str | None = Query(None, max_length=100),
    sort: Literal["name", "spend", "recent"] = "name",
    limit: int = Query(30, ge=1, le=100),
    offset: int = Query(0, ge=0),
) -> dict[str, Any]:
    rows, total = await service.list_vendors(
        session, ctx.org.id, q=q, sort=sort, limit=limit, offset=offset
    )
    return envelope(
        True, "ok", {"items": [r.model_dump(mode="json") for r in rows], "total": total}
    )


@router.get("/{vendor_id}")
async def get_vendor(vendor_id: str, session: Session, ctx: Ctx) -> dict[str, Any]:
    v = await service.get_vendor(session, ctx.org.id, uuid_or_404(vendor_id))
    return envelope(True, "ok", v.model_dump(mode="json"))


@router.patch("/{vendor_id}")
async def update_vendor(
    vendor_id: str, body: VendorPatch, session: Session, ctx: Editor
) -> dict[str, Any]:
    v = await service.update_vendor(session, ctx, uuid_or_404(vendor_id), body)
    return envelope(True, "Saved.", v.model_dump(mode="json"))


@router.post("/{vendor_id}/merge")
async def merge_vendor(
    vendor_id: str, body: MergeIn, session: Session, ctx: Admin
) -> dict[str, Any]:
    v = await service.merge(session, ctx, uuid_or_404(vendor_id), body.into)
    return envelope(True, "Vendors merged.", v.model_dump(mode="json"))
