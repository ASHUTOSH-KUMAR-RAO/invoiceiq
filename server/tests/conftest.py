import os
from collections.abc import AsyncIterator

import pytest
from httpx import ASGITransport, AsyncClient

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost:1/test")
os.environ["CLIENT_URL"] = "http://localhost:5173/,https://app.example.com"

from app.db.session import get_session  # noqa: E402
from app.main import app  # noqa: E402


class FakeSession:
    def __init__(self, fail: bool) -> None:
        self.fail = fail

    async def execute(self, *_: object) -> None:
        if self.fail:
            raise ConnectionError("db down")


def _override(fail: bool) -> None:
    async def dep() -> AsyncIterator[FakeSession]:
        yield FakeSession(fail)

    app.dependency_overrides[get_session] = dep


@pytest.fixture
async def client() -> AsyncIterator[AsyncClient]:
    _override(fail=False)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        yield c
    app.dependency_overrides.clear()


@pytest.fixture
def db_down() -> None:
    _override(fail=True)
