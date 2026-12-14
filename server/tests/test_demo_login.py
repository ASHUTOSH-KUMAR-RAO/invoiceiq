import pytest
from httpx import AsyncClient

from app.core.config import get_settings
from app.core.demo import DEMO_ADMIN_EMAIL
from app.scripts import seed_demo
from tests.conftest import signup


async def test_demo_login_is_off_unless_enabled(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "demo_login_enabled", False)
    await seed_demo.seed()
    r = await client.post("/api/auth/demo-login")
    assert r.status_code == 404 and r.json()["error"]["code"] == "demo_unavailable"
    assert "set-cookie" not in r.headers


async def test_demo_login_needs_the_seeded_workspace(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "demo_login_enabled", True)
    await signup(client)  # a real account must never be reachable this way
    r = await client.post("/api/auth/demo-login")
    assert r.status_code == 404 and r.json()["error"]["code"] == "demo_unavailable"


async def test_demo_login_signs_in_only_as_the_demo_admin(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "demo_login_enabled", True)
    await seed_demo.seed()
    await signup(client, "someone@real.com", "Real Co")
    # no body, no parameters: there is nothing to steer it towards another account
    r = await client.post("/api/auth/demo-login", json={"email": "someone@real.com"})
    assert r.status_code == 200, r.text
    me = r.json()["data"]["me"]
    assert me["user"]["email"] == DEMO_ADMIN_EMAIL
    assert (
        me["active_organization"]["role"] == "ADMIN"
        and me["active_organization"]["name"] == "Demo Traders Pvt Ltd"
    )
    assert "invoiceiq_rt" in r.headers["set-cookie"] and "HttpOnly" in r.headers["set-cookie"]
    # the cookie works like any session
    again = await client.post("/api/auth/refresh")
    assert again.status_code == 200
