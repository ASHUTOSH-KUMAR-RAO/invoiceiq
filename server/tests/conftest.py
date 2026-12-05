import os
import shutil
import tempfile
from collections.abc import AsyncIterator, Awaitable, Callable
from typing import Any

import asyncpg
import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text

TEST_DB = "invoiceiq_test"
BASE = os.environ.get("TEST_DATABASE_BASE", "postgresql://invoiceiq:invoiceiq@localhost:5439")
os.environ["DATABASE_URL"] = f"{BASE}/{TEST_DB}"
os.environ["DIRECT_URL"] = os.environ["DATABASE_URL"]
os.environ["JWT_SECRET"] = "test-secret-test-secret-test-secret-123456"
os.environ["CLIENT_URL"] = "http://localhost:5173/,https://app.example.com"
os.environ["RATE_LIMIT_ENABLED"] = "false"
os.environ["ENVIRONMENT"] = "development"
os.environ["GROQ_API_KEY"] = ""  # tests never reach the real API; they inject a mock
os.environ["WORKER_ENABLED"] = "false"  # tests drive the worker explicitly
os.environ["STORAGE_BACKEND"] = "local"
os.environ["STORAGE_LOCAL_DIR"] = tempfile.mkdtemp(prefix="invoiceiq-test-")

from app.core.limiter import limiter  # noqa: E402
from app.db.base import Base  # noqa: E402
from app.db.session import _sessionmaker, get_engine, get_session  # noqa: E402
from app.main import app  # noqa: E402

ORIGIN = {"Origin": "http://localhost:5173"}
PASSWORD = "Sup3rSecret"

Maker = Callable[[], Awaitable[AsyncClient]]


@pytest.fixture(scope="session", autouse=True)
async def _schema() -> AsyncIterator[None]:
    admin = await asyncpg.connect(f"{BASE}/postgres")
    if not await admin.fetchval("SELECT 1 FROM pg_database WHERE datname=$1", TEST_DB):
        await admin.execute(f'CREATE DATABASE "{TEST_DB}"')
    await admin.close()
    engine = get_engine()
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    yield
    await engine.dispose()


@pytest.fixture(autouse=True)
async def _clean() -> None:
    tables = ", ".join(t.name for t in Base.metadata.sorted_tables)
    async with get_engine().begin() as conn:
        await conn.execute(text(f"TRUNCATE {tables} CASCADE"))
    limiter.reset()


@pytest.fixture(autouse=True)
def _clean_storage() -> None:
    root = os.environ["STORAGE_LOCAL_DIR"]
    for entry in os.listdir(root):
        shutil.rmtree(os.path.join(root, entry), ignore_errors=True)


@pytest.fixture
async def make_client() -> AsyncIterator[Maker]:
    """Each client has its own cookie jar, i.e. its own browser."""
    opened: list[AsyncClient] = []

    async def make() -> AsyncClient:
        c = AsyncClient(transport=ASGITransport(app=app), base_url="http://test", headers=ORIGIN)
        opened.append(c)
        return c

    yield make
    for c in opened:
        await c.aclose()
    app.dependency_overrides.clear()


@pytest.fixture
async def client(make_client: Maker) -> AsyncClient:
    return await make_client()


class FakeSession:
    async def execute(self, *_: object) -> None:
        raise ConnectionError("db down")


@pytest.fixture
def db_down() -> None:
    async def dep() -> AsyncIterator[FakeSession]:
        yield FakeSession()

    app.dependency_overrides[get_session] = dep


async def signup(
    c: AsyncClient, email: str = "owner@acme.com", org: str = "Acme Traders"
) -> dict[str, Any]:
    r = await c.post(
        "/api/auth/register",
        json={"name": "Asha Rao", "email": email, "organization_name": org, "password": PASSWORD},
    )
    assert r.status_code == 201, r.text
    data: dict[str, Any] = r.json()["data"]
    return data


def bearer(session: dict[str, Any]) -> dict[str, str]:
    return {"Authorization": f"Bearer {session['access_token']}"}


async def db_exec(sql: str, **params: Any) -> None:
    async with _sessionmaker()() as s:
        await s.execute(text(sql), params)
        await s.commit()
