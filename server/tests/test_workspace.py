from typing import Any

import pytest
from httpx import AsyncClient

from tests.conftest import PASSWORD, Maker, bearer, db_exec, signup


async def invite_and_join(
    admin: AsyncClient, admin_session: dict[str, Any], make_client: Maker, email: str, role: str
) -> tuple[AsyncClient, dict[str, Any]]:
    r = await admin.post(
        "/api/orgs/current/invitations",
        json={"email": email, "role": role},
        headers=bearer(admin_session),
    )
    assert r.status_code == 201, r.text
    token = r.json()["data"]["invite_link"].split("token=")[1]
    c = await make_client()
    a = await c.post(
        "/api/invitations/accept", json={"token": token, "name": role.title(), "password": PASSWORD}
    )
    assert a.status_code == 200, a.text
    return c, a.json()["data"]


@pytest.fixture
async def team(client: AsyncClient, make_client: Maker) -> dict[str, Any]:
    admin = await signup(client)
    approver_c, approver = await invite_and_join(
        client, admin, make_client, "app@acme.com", "APPROVER"
    )
    uploader_c, uploader = await invite_and_join(
        client, admin, make_client, "up@acme.com", "UPLOADER"
    )
    return {
        "ADMIN": (client, admin),
        "APPROVER": (approver_c, approver),
        "UPLOADER": (uploader_c, uploader),
    }


@pytest.mark.parametrize("role", ["ADMIN", "APPROVER", "UPLOADER"])
async def test_every_role_can_read_workspace_and_members(team: dict[str, Any], role: str) -> None:
    c, s = team[role]
    org = await c.get("/api/orgs/current", headers=bearer(s))
    assert (
        org.status_code == 200
        and org.json()["data"]["role"] == role
        and org.json()["data"]["member_count"] == 3
    )
    members = await c.get("/api/orgs/current/members", headers=bearer(s))
    assert members.status_code == 200 and len(members.json()["data"]) == 3


@pytest.mark.parametrize(
    ("role", "allowed"), [("ADMIN", True), ("APPROVER", False), ("UPLOADER", False)]
)
async def test_admin_only_actions(team: dict[str, Any], role: str, allowed: bool) -> None:
    c, s = team[role]
    h = bearer(s)
    other = team["UPLOADER"][1]["me"]["user"]["id"]
    calls = [
        await c.patch("/api/orgs/current", json={"name": "Renamed Co"}, headers=h),
        await c.post(
            "/api/orgs/current/invitations",
            json={"email": "n@x.com", "role": "UPLOADER"},
            headers=h,
        ),
        await c.get("/api/orgs/current/invitations", headers=h),
        await c.patch(f"/api/orgs/current/members/{other}", json={"role": "APPROVER"}, headers=h),
    ]
    for r in calls:
        assert (r.status_code < 300) is allowed, (role, r.request.url, r.status_code)
        if not allowed:
            assert r.status_code == 403 and r.json()["error"]["code"] == "forbidden"
    if not allowed:
        assert (await c.delete(f"/api/orgs/current/members/{other}", headers=h)).status_code == 403


async def test_admin_can_remove_member_and_removed_user_loses_access(team: dict[str, Any]) -> None:
    admin_c, admin = team["ADMIN"]
    up_c, up = team["UPLOADER"]
    uid = up["me"]["user"]["id"]
    assert (
        await admin_c.delete(f"/api/orgs/current/members/{uid}", headers=bearer(admin))
    ).status_code == 200
    assert (await up_c.get("/api/orgs/current", headers=bearer(up))).status_code == 401


async def test_last_admin_cannot_be_demoted_or_removed(client: AsyncClient) -> None:
    admin = await signup(client)
    uid, h = admin["me"]["user"]["id"], bearer(admin)
    demote = await client.patch(
        f"/api/orgs/current/members/{uid}", json={"role": "UPLOADER"}, headers=h
    )
    remove = await client.delete(f"/api/orgs/current/members/{uid}", headers=h)
    assert demote.status_code == remove.status_code == 409
    assert demote.json()["error"]["code"] == "last_admin"


async def test_second_admin_allows_demotion(team: dict[str, Any]) -> None:
    admin_c, admin = team["ADMIN"]
    app_id = team["APPROVER"][1]["me"]["user"]["id"]
    h = bearer(admin)
    assert (
        await admin_c.patch(
            f"/api/orgs/current/members/{app_id}", json={"role": "ADMIN"}, headers=h
        )
    ).status_code == 200
    me_id = admin["me"]["user"]["id"]
    assert (
        await admin_c.patch(
            f"/api/orgs/current/members/{me_id}", json={"role": "APPROVER"}, headers=h
        )
    ).status_code == 200


async def test_cross_tenant_access_is_blocked(client: AsyncClient, make_client: Maker) -> None:
    a = await signup(client, "a@one.com", "Org One")
    other = await make_client()
    b = await signup(other, "b@two.com", "Org Two")
    a_id, b_id = a["me"]["user"]["id"], b["me"]["user"]["id"]

    # B (admin of their own org) cannot see or touch A's people.
    members = (await other.get("/api/orgs/current/members", headers=bearer(b))).json()["data"]
    assert [m["user_id"] for m in members] == [b_id]
    h = bearer(b)
    assert (
        await other.patch(f"/api/orgs/current/members/{a_id}", json={"role": "UPLOADER"}, headers=h)
    ).status_code == 404
    assert (await other.delete(f"/api/orgs/current/members/{a_id}", headers=h)).status_code == 404

    inv = await client.post(
        "/api/orgs/current/invitations",
        json={"email": "z@z.com", "role": "UPLOADER"},
        headers=bearer(a),
    )
    inv_id = inv.json()["data"]["invitation"]["id"]
    assert (
        await other.delete(f"/api/orgs/current/invitations/{inv_id}", headers=h)
    ).status_code == 404
    assert (await other.get("/api/orgs/current/invitations", headers=h)).json()["data"] == []


async def test_rename_workspace(client: AsyncClient) -> None:
    s = await signup(client)
    r = await client.patch("/api/orgs/current", json={"name": "  New Name  "}, headers=bearer(s))
    assert r.json()["data"]["name"] == "New Name"


async def test_invitation_flow_and_single_use(client: AsyncClient, make_client: Maker) -> None:
    admin = await signup(client)
    r = await client.post(
        "/api/orgs/current/invitations",
        json={"email": "New@Acme.com", "role": "APPROVER"},
        headers=bearer(admin),
    )
    token = r.json()["data"]["invite_link"].split("token=")[1]
    guest = await make_client()
    pv = await guest.post("/api/invitations/preview", json={"token": token})
    assert pv.json()["data"] == {
        "email": "new@acme.com",
        "organization_name": "Acme Traders",
        "role": "APPROVER",
        "account_exists": False,
    }

    missing = await guest.post("/api/invitations/accept", json={"token": token})
    assert (
        missing.status_code == 422 and missing.json()["error"]["code"] == "account_details_required"
    )
    ok = await guest.post(
        "/api/invitations/accept", json={"token": token, "name": "Neel", "password": PASSWORD}
    )
    assert (
        ok.status_code == 200
        and ok.json()["data"]["me"]["active_organization"]["role"] == "APPROVER"
    )

    again = await (await make_client()).post(
        "/api/invitations/accept", json={"token": token, "name": "Eve", "password": PASSWORD}
    )
    assert again.status_code == 400 and again.json()["error"]["code"] == "invitation_invalid"


async def test_expired_invitation_is_rejected(client: AsyncClient, make_client: Maker) -> None:
    admin = await signup(client)
    r = await client.post(
        "/api/orgs/current/invitations",
        json={"email": "late@acme.com", "role": "UPLOADER"},
        headers=bearer(admin),
    )
    token = r.json()["data"]["invite_link"].split("token=")[1]
    await db_exec("UPDATE invitations SET expires_at = now() - interval '1 minute'")
    guest = await make_client()
    for path, body in (
        ("preview", {"token": token}),
        ("accept", {"token": token, "name": "L", "password": PASSWORD}),
    ):
        res = await guest.post(f"/api/invitations/{path}", json=body)
        assert res.status_code == 400 and res.json()["error"]["code"] == "invitation_invalid"


async def test_existing_user_must_sign_in_to_accept(
    client: AsyncClient, make_client: Maker
) -> None:
    admin = await signup(client, "boss@one.com", "Org One")
    other = await make_client()
    me = await signup(other, "dev@two.com", "Org Two")
    r = await client.post(
        "/api/orgs/current/invitations",
        json={"email": "dev@two.com", "role": "APPROVER"},
        headers=bearer(admin),
    )
    token = r.json()["data"]["invite_link"].split("token=")[1]

    anon = await (await make_client()).post("/api/invitations/accept", json={"token": token})
    assert anon.status_code == 401 and anon.json()["error"]["code"] == "login_required"
    wrong = await client.post(
        "/api/invitations/accept", json={"token": token}, headers=bearer(admin)
    )
    assert wrong.status_code == 403 and wrong.json()["error"]["code"] == "wrong_account"

    ok = await other.post("/api/invitations/accept", json={"token": token}, headers=bearer(me))
    assert ok.status_code == 200
    data = ok.json()["data"]["me"]
    assert data["active_organization"]["name"] == "Org One" and len(data["memberships"]) == 2


async def test_inviting_a_member_conflicts_and_reinvite_replaces(client: AsyncClient) -> None:
    admin = await signup(client)
    h = bearer(admin)
    dup = await client.post(
        "/api/orgs/current/invitations",
        json={"email": "owner@acme.com", "role": "UPLOADER"},
        headers=h,
    )
    assert dup.status_code == 409 and dup.json()["error"]["code"] == "already_member"
    for _ in range(2):
        await client.post(
            "/api/orgs/current/invitations",
            json={"email": "p@acme.com", "role": "UPLOADER"},
            headers=h,
        )
    pending = (await client.get("/api/orgs/current/invitations", headers=h)).json()["data"]
    assert len(pending) == 1
    assert (
        await client.delete(f"/api/orgs/current/invitations/{pending[0]['id']}", headers=h)
    ).status_code == 200


async def test_login_is_rate_limited(client: AsyncClient) -> None:
    from app.core.limiter import limiter

    limiter.enabled = True
    try:
        codes = [
            (
                await client.post("/api/auth/login", json={"email": "a@b.com", "password": "x"})
            ).status_code
            for _ in range(12)
        ]
    finally:
        limiter.enabled = False
    assert codes[:10] == [401] * 10 and codes[10:] == [429, 429]
