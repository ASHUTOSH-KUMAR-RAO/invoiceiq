import asyncio
import logging
from collections.abc import AsyncIterator
from functools import lru_cache

from sqlalchemy import text
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from app.core.config import get_settings

log = logging.getLogger("app.db")


@lru_cache
def get_engine() -> AsyncEngine:
    return create_async_engine(
        get_settings().database_url,
        pool_size=5,
        max_overflow=5,
        pool_timeout=10,
        pool_recycle=1800,
        pool_pre_ping=True,
        connect_args={"timeout": 10},
    )


@lru_cache
def _sessionmaker() -> async_sessionmaker[AsyncSession]:
    return async_sessionmaker(get_engine(), expire_on_commit=False)


async def get_session() -> AsyncIterator[AsyncSession]:
    async with _sessionmaker()() as session:
        yield session


async def ping_db(session: AsyncSession, attempts: int = 3, delay: float = 0.5) -> bool:
    """SELECT 1 with retries, so a cold-starting database doesn't fail the first check."""
    for attempt in range(1, attempts + 1):
        try:
            await session.execute(text("SELECT 1"))
            return True
        except Exception as exc:
            log.warning("db ping failed", extra={"attempt": attempt, "error": type(exc).__name__})
            if attempt < attempts:
                await asyncio.sleep(delay * attempt)
    return False


async def dispose_engine() -> None:
    await get_engine().dispose()
