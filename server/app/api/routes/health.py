from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.db.session import get_session, ping_db
from app.schemas.response import envelope

router = APIRouter(tags=["health"])


@router.get("/health")
async def health(session: AsyncSession = Depends(get_session)) -> dict[str, object]:
    if not await ping_db(session):
        raise AppError("Database is unreachable.", status_code=503, code="db_unavailable")
    return envelope(True, "ok", {"status": "ok", "database": "up"})
