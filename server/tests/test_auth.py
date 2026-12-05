import jwt
import pytest
from httpx import AsyncClient

from app.core.config import get_settings
from app.core.security import utcnow
from tests.conftest import PASSWORD, Maker, bearer, signup


async def test_register_creates_admin_workspace_and_cookie(client: AsyncClient) -> None:
    data = await signup(client)
    assert data["me"]["active_organization"]["role"] == "ADMIN"
    assert data["me"]["active_organization"]["slug"] == "acme-traders"
    cookie = next(h for h in client.cookies.jar if h.name == "invoiceiq_rt")
    assert cookie.path == "/api/auth"
    header = (
        await client.post("/api/auth/login", json={"email": "owner@acme.com", "password": PASSWORD})
    ).headers["set-cookie"]
    assert (
        "HttpOnly" in header and "SameSite=lax" in header and "Secure" not in header
    )  # dev: not Secure


async def test_register_rejects_duplicate_email(client: AsyncClient) -> None:
    await signup(client)
    r = await client.post(
        "/api/auth/register",
        json={
            "name": "X",
            "email": "OWNER@acme.com",
            "organization_name": "Other Co",
            "password": PASSWORD,
        },
    )
    assert r.status_code == 409 and r.json()["error"]["code"] == "email_taken"


@pytest.mark.parametrize("password", ["short1", "allletters", "12345678", "a1" * 40])
async def test_register_rejects_weak_passwords(client: AsyncClient, password: str) -> None:
    r = await client.post(
        "/api/auth/register",
        json={"name": "X", "email": "x@y.com", "organization_name": "Co", "password": password},
    )
    assert r.status_code == 422 and r.json()["error"]["details"][0]["field"] == "password"


async def test_login_errors_are_identical_for_unknown_email_and_bad_password(
    client: AsyncClient,
) -> None:
    await signup(client)
    bad_pw = await client.post(
        "/api/auth/login", json={"email": "owner@acme.com", "password": "wrong-pass1"}
    )
    no_user = await client.post(
        "/api/auth/login", json={"email": "nobody@acme.com", "password": "wrong-pass1"}
    )
    assert bad_pw.status_code == no_user.status_code == 401
    assert bad_pw.json() == no_user.json()
    ok = await client.post(
        "/api/auth/login", json={"email": "Owner@Acme.com", "password": PASSWORD}
    )
    assert ok.status_code == 200


async def test_me_requires_valid_token(client: AsyncClient) -> None:
    s = await signup(client)
    assert (await client.get("/api/auth/me")).status_code == 401
    assert (
        await client.get("/api/auth/me", headers={"Authorization": "Bearer junk"})
    ).status_code == 401
    r = await client.get("/api/auth/me", headers=bearer(s))
    assert r.status_code == 200 and r.json()["data"]["user"]["email"] == "owner@acme.com"
    assert len(r.json()["data"]["memberships"]) == 1


async def test_expired_access_token_is_rejected(client: AsyncClient) -> None:
    s = await signup(client)
    claims = jwt.decode(s["access_token"], options={"verify_signature": False})
    claims["exp"] = int(utcnow().timestamp()) - 10
    token = jwt.encode(claims, get_settings().jwt_secret, algorithm="HS256")
    r = await client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 401


async def test_refresh_rotates_and_reuse_revokes_everything(
    client: AsyncClient, make_client: Maker
) -> None:
    await signup(client)
    old = client.cookies["invoiceiq_rt"]
    r1 = await client.post("/api/auth/refresh")
    assert r1.status_code == 200
    new = client.cookies["invoiceiq_rt"]
    assert new != old

    # An attacker replays the already-used token from another browser.
    thief = await make_client()
    thief.cookies.set("invoiceiq_rt", old, path="/api/auth")
    r2 = await thief.post("/api/auth/refresh")
    assert r2.status_code == 401 and r2.json()["error"]["code"] == "token_reuse"

    # ...which also kills the legitimate, newer token.
    r3 = await client.post("/api/auth/refresh")
    assert r3.status_code == 401


async def test_refresh_and_logout_check_origin(client: AsyncClient) -> None:
    await signup(client)
    for path in ("/api/auth/refresh", "/api/auth/logout"):
        evil = await client.post(path, headers={"Origin": "https://evil.example"})
        assert evil.status_code == 403 and evil.json()["error"]["code"] == "bad_origin"
    allowed = await client.post("/api/auth/refresh", headers={"Origin": "https://app.example.com"})
    assert allowed.status_code == 200


async def test_refresh_without_cookie_fails(client: AsyncClient) -> None:
    r = await client.post("/api/auth/refresh")
    assert r.status_code == 401 and r.json()["error"]["code"] == "session_expired"


async def test_logout_revokes_refresh_token(client: AsyncClient) -> None:
    await signup(client)
    stale = client.cookies["invoiceiq_rt"]
    assert (await client.post("/api/auth/logout")).status_code == 200
    client.cookies.set("invoiceiq_rt", stale, path="/api/auth")
    assert (await client.post("/api/auth/refresh")).status_code == 401
