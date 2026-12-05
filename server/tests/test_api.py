import pytest
from httpx import AsyncClient
from pydantic import BaseModel

from app.main import app


async def test_health_ok(client: AsyncClient) -> None:
    r = await client.get("/api/health")
    assert r.status_code == 200
    body = r.json()
    assert body["success"] is True and body["data"]["database"] == "up" and body["error"] is None
    assert r.headers["x-request-id"] and r.headers["x-content-type-options"] == "nosniff"


async def test_health_db_down(
    client: AsyncClient, db_down: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def fast(*_: object, **__: object) -> None: ...

    monkeypatch.setattr("app.db.session.asyncio.sleep", fast)
    r = await client.get("/api/health")
    assert r.status_code == 503
    assert r.json()["success"] is False and r.json()["error"]["code"] == "db_unavailable"


async def test_404_format(client: AsyncClient) -> None:
    r = await client.get("/api/nope")
    assert r.status_code == 404
    assert r.json() == {
        "success": False,
        "message": "Not Found",
        "data": None,
        "error": {"code": "not_found", "details": None},
    }


async def test_validation_error_format(client: AsyncClient) -> None:
    class Body(BaseModel):
        email: str

    @app.post("/api/_echo")
    async def echo(body: Body) -> dict[str, str]:
        return {"email": body.email}

    r = await client.post("/api/_echo", json={})
    assert r.status_code == 422
    err = r.json()["error"]
    assert err["code"] == "validation_error" and err["details"][0]["field"] == "email"


async def test_cors_normalizes_origins(client: AsyncClient) -> None:
    ok = await client.get("/api/health", headers={"Origin": "http://localhost:5173"})
    assert ok.headers["access-control-allow-origin"] == "http://localhost:5173"
    bad = await client.get("/api/health", headers={"Origin": "https://evil.example"})
    assert "access-control-allow-origin" not in bad.headers
