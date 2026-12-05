"""Side effects (live events, email) that must only happen once the data is really committed."""

from collections.abc import Callable

from sqlalchemy.ext.asyncio import AsyncSession


def after_commit(session: AsyncSession, fn: Callable[[], None]) -> None:
    session.info.setdefault("after_commit", []).append(fn)


async def commit(session: AsyncSession) -> None:
    await session.commit()
    for fn in session.info.pop("after_commit", []):
        fn()


async def rollback(session: AsyncSession) -> None:
    session.info.pop("after_commit", None)
    await session.rollback()
