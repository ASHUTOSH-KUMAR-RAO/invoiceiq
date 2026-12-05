"""Audit log, comments, notifications and email, the overdue job, and vendors."""

# ruff: noqa: F811  (pytest fixtures are imported and then taken as parameters)

import asyncio
import json
import uuid
from datetime import timedelta
from decimal import Decimal as D
from typing import Any

import httpx
import pytest
from httpx import AsyncClient
from sqlalchemy import select, text

from app.core.config import get_settings
from app.db.session import _sessionmaker
from app.models import Invoice, InvoiceStatus, Notification, ScheduledJob, Vendor
from app.services import email, overdue
from app.services.documents.events import hub
from app.services.invoices.review import ensure_vendor, today_ist
from tests.conftest import Maker, bearer, db_exec, signup
from tests.test_workflow import Team, act, detail, mk, pending, uid
from tests.test_workspace import invite_and_join, team  # noqa: F401  (fixture)

S = InvoiceStatus


async def audit(c: AsyncClient, s: dict[str, Any], query: str = "") -> list[dict[str, Any]]:
    r = await c.get(f"/api/audit-log?limit=100{query}", headers=bearer(s))
    assert r.status_code == 200, r.text
    items: list[dict[str, Any]] = r.json()["data"]["items"]
    return items


# ───────────────────────── audit log ─────────────────────────
async def test_edits_write_before_and_after_values_with_ip_and_agent(team: Team) -> None:
    inv = await mk(team["UPLOADER"][1], status=S.NEEDS_REVIEW, total="500.00", vendor="Old Name")
    c, s = team["UPLOADER"]
    r = await c.patch(
        f"/api/invoices/{inv}",
        json={"vendor_name": "New Name", "total": "750.00"},
        headers={**bearer(s), "User-Agent": "pytest-agent/1.0"},
    )
    assert r.status_code == 200
    rows = await audit(*team["ADMIN"], f"&entity_id={inv}&action=invoice.edited")
    assert len(rows) == 1
    e = rows[0]
    assert e["changes"]["vendor_name"] == {"before": "Old Name", "after": "New Name"}
    assert e["changes"]["total"] == {"before": "500.00", "after": "750.00"}
    assert e["actor_name"] == "Uploader" and e["actor_id"] == uid(s)
    assert e["user_agent"] == "pytest-agent/1.0" and e["ip"]
    assert e["entity_type"] == "invoice" and e["created_at"]


async def test_every_kind_of_change_is_audited(team: Team, make_client: Maker) -> None:
    c, s = team["ADMIN"]
    inv = await pending(team)
    await act(c, s, inv, "approve")
    await act(c, s, inv, "hold", {"reason": "check"})
    await act(c, s, inv, "release")
    await act(*team["UPLOADER"], inv, "submit")
    await act(c, s, inv, "reject", {"reason": "bad scan"})
    paid = await pending(team)
    await act(c, s, paid, "approve")
    await act(
        c,
        s,
        paid,
        "pay",
        {"payment_date": today_ist().isoformat(), "method": "UPI", "reference": "r1"},
    )
    vendor_id = await ensure_vendor_for(team["ADMIN"][1], "Acme Supplies", "27AAPFU0939F1ZV")
    await c.patch(f"/api/vendors/{vendor_id}", json={"payment_terms_days": 30}, headers=bearer(s))
    await c.patch("/api/orgs/current", json={"name": "Renamed"}, headers=bearer(s))
    member = uid(team["UPLOADER"][1])
    await c.patch(
        f"/api/orgs/current/members/{member}", json={"role": "APPROVER"}, headers=bearer(s)
    )
    await c.post(
        "/api/orgs/current/invitations",
        json={"email": "n@x.com", "role": "UPLOADER"},
        headers=bearer(s),
    )
    await c.put(
        "/api/settings/approval-rules", json={"tiers": [{"approvals": 1}]}, headers=bearer(s)
    )
    await c.delete(f"/api/orgs/current/members/{member}", headers=bearer(s))
    await c.delete(f"/api/documents/{paid}", headers=bearer(s))
    seen = {r["action"] for r in await audit(c, s)}
    assert {
        "invoice.submit",
        "invoice.approve",
        "invoice.hold",
        "invoice.release",
        "invoice.reject",
        "invoice.pay",
        "vendor.updated",
        "organization.renamed",
        "member.role_changed",
        "member.invited",
        "settings.approval_rules_updated",
        "member.removed",
        "invoice.deleted",
        "member.joined",
    } <= seen
    role = next(r for r in await audit(c, s, "&action=member.role_changed"))
    assert role["changes"]["role"] == {"before": "UPLOADER", "after": "APPROVER"}
    rules = next(r for r in await audit(c, s, "&action=settings.approval_rules_updated"))
    assert rules["changes"]["tiers"]["after"] == [
        {"max_amount": None, "approvals": 1, "require_admin": False}
    ]
    pay = next(r for r in await audit(c, s, "&action=invoice.pay"))
    assert pay["changes"]["status"] == {"before": "APPROVED", "after": "PAID"}
    assert pay["changes"]["reference"] == {"before": None, "after": "r1"}


async def ensure_vendor_for(owner: dict[str, Any], name: str, gstin: str) -> str:
    async with _sessionmaker()() as s:
        vid = await ensure_vendor(
            s, uuid.UUID(owner["me"]["active_organization"]["id"]), name, gstin
        )
        await s.commit()
        assert vid is not None
        return str(vid)


async def test_audit_rows_cannot_be_updated_or_deleted(team: Team) -> None:
    inv = await pending(team)
    await act(*team["ADMIN"], inv, "approve")
    with pytest.raises(Exception, match="append-only"):
        await db_exec("UPDATE audit_logs SET actor_name = 'Mallory'")
    with pytest.raises(Exception, match="append-only"):
        await db_exec("DELETE FROM audit_logs")
    c, s = team["ADMIN"]
    some = (await audit(c, s))[0]["id"]
    for method in ("put", "patch", "delete", "post"):
        r = await getattr(c, method)(f"/api/audit-log/{some}", headers=bearer(s))
        assert r.status_code in (404, 405), method
    assert (await c.delete("/api/audit-log", headers=bearer(s))).status_code in (404, 405)
    assert len(await audit(c, s)) > 0  # still all there


async def test_audit_log_is_admin_only_filterable_and_org_scoped(
    team: Team, make_client: Maker
) -> None:
    inv = await pending(team)
    await act(*team["ADMIN"], inv, "reject", {"reason": "wrong"})
    for role in ("APPROVER", "UPLOADER"):
        assert (
            await team[role][0].get("/api/audit-log", headers=bearer(team[role][1]))
        ).status_code == 403
    c, s = team["ADMIN"]
    assert {r["entity_id"] for r in await audit(c, s, f"&entity_id={inv}")} == {inv}
    assert all(r["actor_id"] == uid(s) for r in await audit(c, s, f"&actor_id={uid(s)}"))
    assert all(r["action"].startswith("invoice.") for r in await audit(c, s, "&action=invoice."))
    assert all(r["entity_type"] == "member" for r in await audit(c, s, "&entity_type=member"))
    today = today_ist().isoformat()
    assert await audit(c, s, f"&date_from={today}&date_to={today}")
    assert await audit(c, s, "&date_from=2000-01-01&date_to=2000-01-02") == []
    page1 = (await c.get("/api/audit-log?limit=2", headers=bearer(s))).json()["data"]
    page2 = (
        await c.get(f"/api/audit-log?limit=2&cursor={page1['next_cursor']}", headers=bearer(s))
    ).json()["data"]
    assert not {r["id"] for r in page1["items"]} & {r["id"] for r in page2["items"]}
    other = await make_client()
    stranger = await signup(other, "x@other.com", "Other Co")
    assert await audit(other, stranger) == []
    assert await audit(other, stranger, f"&entity_id={inv}") == []


# ───────────────────────── comments ─────────────────────────
async def post_comment(
    c: AsyncClient, s: dict[str, Any], inv: str, body: str, mentions: list[str] | None = None
) -> Any:
    return await c.post(
        f"/api/invoices/{inv}/comments",
        json={"body": body, "mentions": mentions or []},
        headers=bearer(s),
    )


def kinds(box: dict[str, Any]) -> list[str]:
    return [n["kind"] for n in box["items"]]


async def inbox_of(c: AsyncClient, s: dict[str, Any]) -> dict[str, Any]:
    r = await c.get("/api/notifications", headers=bearer(s))
    data: dict[str, Any] = r.json()["data"]
    return data


async def test_mentions_notify_only_real_members_named_in_the_text(
    team: Team, make_client: Maker
) -> None:
    inv = await pending(team)
    outsider = await signup(await make_client(), "x@other.com", "Other Co")
    r = await post_comment(
        *team["UPLOADER"],
        inv,
        "Hey @Approver please look, cc @Asha Rao",
        [
            uid(team["APPROVER"][1]),
            uid(outsider),
            uid(team["UPLOADER"][1]),
        ],  # outsider, and yourself
    )
    assert r.status_code == 201
    item = r.json()["data"]["items"][0]
    assert [m["name"] for m in item["mentions"]] == ["Approver"]  # the admin's id wasn't sent
    got = [n for n in (await inbox_of(*team["APPROVER"]))["items"] if n["kind"] == "MENTIONED"]
    assert (
        len(got) == 1
        and "Uploader mentioned you" in got[0]["title"]
        and got[0]["invoice_id"] == inv
    )
    assert [n for n in (await inbox_of(*team["ADMIN"]))["items"] if n["kind"] == "MENTIONED"] == []
    assert [
        n for n in (await inbox_of(*team["UPLOADER"]))["items"] if n["kind"] == "MENTIONED"
    ] == []
    # an id whose @Name isn't actually in the text is ignored
    r = await post_comment(*team["UPLOADER"], inv, "no mention here", [uid(team["ADMIN"][1])])
    assert r.json()["data"]["items"][-1]["mentions"] == []


async def test_edit_window_soft_delete_and_ownership(team: Team) -> None:
    inv = await pending(team)
    c, s = team["UPLOADER"]
    first = (await post_comment(c, s, inv, "first")).json()["data"]["items"][0]
    assert first["can_edit"] and first["can_delete"]
    r = await c.patch(
        f"/api/invoices/{inv}/comments/{first['id']}", json={"body": "edited"}, headers=bearer(s)
    )
    edited = r.json()["data"]["items"][0]
    assert edited["body"] == "edited" and edited["edited_at"]
    ac, a = team["ADMIN"]
    assert (
        await ac.patch(
            f"/api/invoices/{inv}/comments/{first['id']}", json={"body": "x"}, headers=bearer(a)
        )
    ).status_code == 403
    assert (
        await ac.delete(f"/api/invoices/{inv}/comments/{first['id']}", headers=bearer(a))
    ).status_code == 403
    await db_exec("UPDATE comments SET created_at = now() - interval '6 minutes'")
    late = await c.patch(
        f"/api/invoices/{inv}/comments/{first['id']}", json={"body": "too late"}, headers=bearer(s)
    )
    assert late.status_code == 409 and late.json()["error"]["code"] == "edit_window_closed"
    listed = (await c.get(f"/api/invoices/{inv}/comments", headers=bearer(s))).json()["data"][
        "items"
    ][0]
    assert listed["can_edit"] is False and listed["can_delete"] is True
    d = await c.delete(f"/api/invoices/{inv}/comments/{first['id']}", headers=bearer(s))
    gone = d.json()["data"]["items"][0]
    assert gone["deleted"] and gone["body"] is None and gone["mentions"] == []
    assert (
        await c.delete(f"/api/invoices/{inv}/comments/{first['id']}", headers=bearer(s))
    ).status_code == 404
    async with _sessionmaker()() as ses:  # soft: the row is still there
        assert (
            await ses.scalar(text("SELECT count(*) FROM comments WHERE deleted_at IS NOT NULL"))
            == 1
        )
    assert (await post_comment(c, s, inv, "")).status_code == 422
    assert (await post_comment(c, s, inv, "x" * 2001)).status_code == 422


async def test_comments_stream_live_and_stay_inside_the_org(team: Team, make_client: Maker) -> None:
    inv = await pending(team)
    org = uuid.UUID(team["ADMIN"][1]["me"]["active_organization"]["id"])
    q = hub.subscribe(org)
    try:
        await post_comment(*team["UPLOADER"], inv, "ping")
        assert q.get_nowait() == {"type": "comment", "comment": {"invoice_id": inv}}
    finally:
        hub.unsubscribe(org, q)
    other = await make_client()
    stranger = await signup(other, "x@other.com", "Other Co")
    assert (
        await other.get(f"/api/invoices/{inv}/comments", headers=bearer(stranger))
    ).status_code == 404
    assert (await post_comment(other, stranger, inv, "hi")).status_code == 404


# ───────────────────────── notifications ─────────────────────────
async def test_submit_assigns_eligible_approvers_only_and_outcomes_reach_the_team(
    team: Team,
) -> None:
    inv = await pending(team)  # uploader: Uploader, reviewer: Approver
    assert kinds(await inbox_of(*team["ADMIN"])) == ["ASSIGNED"]
    assert kinds(await inbox_of(*team["APPROVER"])) == []  # reviewed it: not asked to approve
    assert kinds(await inbox_of(*team["UPLOADER"])) == []
    await act(*team["ADMIN"], inv, "approve")
    assert kinds(await inbox_of(*team["UPLOADER"])) == ["APPROVED"]
    assert kinds(await inbox_of(*team["APPROVER"])) == ["APPROVED"]
    assert kinds(await inbox_of(*team["ADMIN"])) == ["ASSIGNED"]  # not told about their own act
    await act(
        *team["ADMIN"],
        inv,
        "pay",
        {"payment_date": today_ist().isoformat(), "method": "UPI", "reference": "r"},
    )
    assert kinds(await inbox_of(*team["UPLOADER"])) == ["PAID", "APPROVED"]
    rej = await pending(team)
    await act(*team["ADMIN"], rej, "reject", {"reason": "Wrong GSTIN"})
    top = (await inbox_of(*team["UPLOADER"]))["items"][0]
    assert top["kind"] == "REJECTED" and "Wrong GSTIN" in top["body"] and top["invoice_id"] == rej


async def test_read_state_unread_count_paging_and_isolation(team: Team) -> None:
    for _ in range(3):
        await pending(team)
    c, s = team["ADMIN"]
    box = await inbox_of(c, s)
    assert box["unread"] == 3 and all(not n["read"] for n in box["items"])
    one = box["items"][0]["id"]
    assert (await c.post(f"/api/notifications/{one}/read", headers=bearer(s))).status_code == 200
    assert (await inbox_of(c, s))["unread"] == 2
    page = (await c.get("/api/notifications?limit=2", headers=bearer(s))).json()["data"]
    assert len(page["items"]) == 2 and page["next_cursor"]
    rest = (
        await c.get(f"/api/notifications?limit=2&cursor={page['next_cursor']}", headers=bearer(s))
    ).json()["data"]
    assert len(rest["items"]) == 1 and rest["next_cursor"] is None
    other, os_ = team["APPROVER"]  # someone else's notification looks like it doesn't exist
    assert (
        await other.post(f"/api/notifications/{one}/read", headers=bearer(os_))
    ).status_code == 404
    assert (await c.post("/api/notifications/read-all", headers=bearer(s))).status_code == 200
    assert (await inbox_of(c, s))["unread"] == 0
    assert (await c.get("/api/notifications")).status_code == 401


async def test_notifications_are_pushed_only_to_their_recipient(team: Team) -> None:
    org = uuid.UUID(team["ADMIN"][1]["me"]["active_organization"]["id"])
    q = hub.subscribe(org)
    try:
        await pending(team)
        events = []
        while not q.empty():
            events.append(q.get_nowait())
    finally:
        hub.unsubscribe(org, q)
    pushed = [e for e in events if e["type"] == "notification"]
    assert [e["to"] for e in pushed] == [uid(team["ADMIN"][1])]
    assert (
        pushed[0]["notification"]["kind"] == "ASSIGNED"
        and pushed[0]["notification"]["read"] is False
    )


# ───────────────────────── email ─────────────────────────
class Outbox:
    def __init__(self) -> None:
        self.sent: list[dict[str, Any]] = []
        email.transport = httpx.MockTransport(self)

    def __call__(self, request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        body["auth"] = request.headers["authorization"]
        self.sent.append(body)
        return httpx.Response(200, json={"id": "e1"})


@pytest.fixture
def outbox(monkeypatch: pytest.MonkeyPatch) -> Outbox:
    monkeypatch.setattr(get_settings(), "resend_api_key", "re_test_key")
    return Outbox()


@pytest.fixture(autouse=True)
def _reset_email() -> Any:
    yield
    email.transport = None


async def test_email_is_sent_for_approval_requests_rejections_and_mentions_only(
    team: Team, outbox: Outbox
) -> None:
    inv = await pending(team)
    await post_comment(*team["UPLOADER"], inv, "ping @Asha Rao", [uid(team["ADMIN"][1])])
    await act(*team["ADMIN"], inv, "reject", {"reason": "Wrong GSTIN"})
    paid = await pending(team)
    await act(*team["ADMIN"], paid, "approve")  # APPROVED and PAID are in-app only
    await act(
        *team["ADMIN"],
        paid,
        "pay",
        {"payment_date": today_ist().isoformat(), "method": "NEFT", "reference": "r"},
    )
    await email.drain()
    subjects = sorted(m["subject"] for m in outbox.sent)
    assert any("needs your approval" in x for x in subjects)
    assert any("mentioned you" in x for x in subjects)
    assert any("was rejected" in x for x in subjects)
    assert not any("approved" in x or "paid" in x for x in subjects)
    first = outbox.sent[0]
    assert first["auth"] == "Bearer re_test_key" and first["to"] and "/invoices/" in first["html"]


async def test_email_respects_the_per_user_setting(team: Team, outbox: Outbox) -> None:
    c, s = team["ADMIN"]
    assert (await c.get("/api/me/notification-settings", headers=bearer(s))).json()["data"] == {
        "email_enabled": True,
        "email_available": True,
    }
    off = await c.patch(
        "/api/me/notification-settings", json={"email_enabled": False}, headers=bearer(s)
    )
    assert off.json()["data"]["email_enabled"] is False
    await pending(team)
    await email.drain()
    assert outbox.sent == []  # the admin was the only recipient, and opted out
    assert (await inbox_of(c, s))["unread"] == 1  # but the in-app notification is still there
    assert (
        await c.patch(
            "/api/me/notification-settings", json={"email_enabled": "maybe"}, headers=bearer(s)
        )
    ).status_code == 422


async def test_without_a_key_everything_stays_in_app(
    team: Team, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "resend_api_key", None)
    calls: list[int] = []

    def hit(_: httpx.Request) -> httpx.Response:
        calls.append(1)
        return httpx.Response(200)

    email.transport = httpx.MockTransport(hit)
    await pending(team)
    await email.drain()
    assert calls == [] and (await inbox_of(*team["ADMIN"]))["unread"] == 1
    prefs = (
        await team["ADMIN"][0].get(
            "/api/me/notification-settings", headers=bearer(team["ADMIN"][1])
        )
    ).json()["data"]
    assert prefs["email_available"] is False


async def test_a_failing_email_provider_never_breaks_the_action(
    team: Team, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "resend_api_key", "re_test_key")
    email.transport = httpx.MockTransport(lambda r: httpx.Response(500))
    inv = await mk(team["UPLOADER"][1], reviewer=team["APPROVER"][1])
    assert (await act(*team["UPLOADER"], inv, "submit")).status_code == 200
    await email.drain()
    assert (await detail(*team["ADMIN"], inv))["status"] == "PENDING_APPROVAL"


# ───────────────────────── overdue job ─────────────────────────
async def test_overdue_check_notifies_once_per_day_even_when_run_concurrently(
    team: Team, monkeypatch: pytest.MonkeyPatch
) -> None:
    today = today_ist()
    up = team["UPLOADER"][1]
    late = await mk(up, due=today - timedelta(days=2), reviewer=team["APPROVER"][1])
    await mk(up, due=today + timedelta(days=2))  # not due yet
    await mk(up, status=S.PAID, due=today - timedelta(days=9))  # paid
    maker = _sessionmaker()
    results = await asyncio.gather(*[overdue.run_daily(maker) for _ in range(4)])
    assert sorted(results) == [0, 0, 0, 2]  # the admin and the uploader, from one run only
    async with maker() as s:
        rows = list(await s.scalars(select(Notification).where(Notification.kind == "OVERDUE")))
        assert {str(r.user_id) for r in rows} == {uid(team["ADMIN"][1]), uid(up)}
        assert all(str(r.invoice_id) == late and "2 days ago" in r.body for r in rows)
        assert (await s.get(ScheduledJob, overdue.JOB)).last_run_date == today  # type: ignore[union-attr]
    assert await overdue.run_daily(maker) == 0  # same day: nothing more
    await db_exec("UPDATE scheduled_jobs SET last_run_date = last_run_date - 1")
    assert await overdue.run_daily(maker) == 0  # even a re-run never notifies twice for one day
    tomorrow = today + timedelta(days=1)
    monkeypatch.setattr(overdue, "today_ist", lambda: tomorrow)
    assert await overdue.run_daily(maker) == 2  # the next day nags again
    async with maker() as s:
        rows = list(await s.scalars(select(Notification).where(Notification.kind == "OVERDUE")))
        assert len(rows) == 4 and any("3 days ago" in r.body for r in rows)


# ───────────────────────── vendors ─────────────────────────
async def vendor_with_invoices(
    owner: dict[str, Any], t: Team, name: str, gstin: str, *specs: tuple[S, str]
) -> str:
    vid = await ensure_vendor_for(owner, name, gstin)
    for status, total in specs:
        await mk(
            t["UPLOADER"][1], status=status, total=total, vendor=name, vendor_id=uuid.UUID(vid)
        )
    return vid


async def test_vendor_list_stats_search_and_sort(team: Team) -> None:
    o = team["ADMIN"][1]
    a = await vendor_with_invoices(
        o,
        team,
        "Alpha Steel",
        "27AAPFU0939F1ZV",
        (S.APPROVED, "1000.00"),
        (S.PAID, "2500.50"),
        (S.NEEDS_REVIEW, "999.00"),
        (S.FAILED, "5.00"),
    )
    b = await vendor_with_invoices(o, team, "Bravo Paper", "29AAGCB7383J1Z4", (S.PAID, "9000.00"))
    await vendor_with_invoices(o, team, "Charlie Tools", "07AAACR5055K1Z9")
    c, s = team["UPLOADER"]  # every role can read
    r = (await c.get("/api/vendors", headers=bearer(s))).json()["data"]
    assert [v["name"] for v in r["items"]] == ["Alpha Steel", "Bravo Paper", "Charlie Tools"] and r[
        "total"
    ] == 3
    alpha = r["items"][0]
    assert alpha["invoice_count"] == 3  # failed extractions don't count
    assert D(alpha["total_spend"]) == D("3500.50")  # approved + paid only
    assert r["items"][2]["invoice_count"] == 0 and D(r["items"][2]["total_spend"]) == 0
    spend = (await c.get("/api/vendors?sort=spend", headers=bearer(s))).json()["data"]["items"]
    assert [v["name"] for v in spend][:2] == ["Bravo Paper", "Alpha Steel"]
    assert [
        v["id"]
        for v in (await c.get("/api/vendors?q=bravo", headers=bearer(s))).json()["data"]["items"]
    ] == [b]
    assert [
        v["id"]
        for v in (await c.get("/api/vendors?q=27AAPF", headers=bearer(s))).json()["data"]["items"]
    ] == [a]
    assert (await c.get("/api/vendors?q=%25", headers=bearer(s))).json()["data"][
        "items"
    ] == []  # LIKE chars are literal
    assert (
        len(
            (await c.get("/api/vendors?limit=2&offset=2", headers=bearer(s))).json()["data"][
                "items"
            ]
        )
        == 1
    )
    one = (await c.get(f"/api/vendors/{a}", headers=bearer(s))).json()["data"]
    assert one["name"] == "Alpha Steel" and one["last_invoice_date"] is None
    inv_list = (await c.get(f"/api/invoices?vendor_id={a}", headers=bearer(s))).json()["data"][
        "items"
    ]
    assert len(inv_list) == 4


async def test_vendor_edit_rbac_validation_and_due_date_suggestion(team: Team) -> None:
    vid = await vendor_with_invoices(team["ADMIN"][1], team, "Alpha Steel", "27AAPFU0939F1ZV")
    body = {
        "name": "Alpha Steel Ltd",
        "address": "1 Mill Rd",
        "contact_email": "ap@alpha.in",
        "payment_terms_days": 30,
    }
    assert (
        await team["UPLOADER"][0].patch(
            f"/api/vendors/{vid}", json=body, headers=bearer(team["UPLOADER"][1])
        )
    ).status_code == 403
    c, s = team["APPROVER"]
    r = await c.patch(f"/api/vendors/{vid}", json=body, headers=bearer(s))
    assert r.status_code == 200 and r.json()["data"]["payment_terms_days"] == 30
    for bad in (
        {"contact_email": "nope"},
        {"payment_terms_days": -1},
        {"payment_terms_days": 9999},
        {"name": None},
        {"bogus": 1},
    ):
        assert (
            await c.patch(f"/api/vendors/{vid}", json=bad, headers=bearer(s))
        ).status_code == 422
    cleared = await c.patch(f"/api/vendors/{vid}", json={"address": None}, headers=bearer(s))
    assert (
        cleared.json()["data"]["address"] is None
        and cleared.json()["data"]["name"] == "Alpha Steel Ltd"
    )
    inv = await mk(team["UPLOADER"][1], status=S.NEEDS_REVIEW, vendor_id=uuid.UUID(vid))
    await db_exec(
        "UPDATE invoices SET invoice_date = '2026-12-01', due_date = NULL WHERE id = :i",
        i=uuid.UUID(inv),
    )
    assert (await detail(c, s, inv))["workflow"]["suggested_due_date"] == "2026-12-31"
    await db_exec("UPDATE invoices SET due_date = '2026-12-10' WHERE id = :i", i=uuid.UUID(inv))
    assert (await detail(c, s, inv))["workflow"]["suggested_due_date"] is None  # already has one


async def test_merging_vendors_moves_invoices_and_redirects_future_matches(team: Team) -> None:
    o = team["ADMIN"][1]
    keep = await vendor_with_invoices(o, team, "Alpha Steel", "27AAPFU0939F1ZV", (S.PAID, "100.00"))
    dupe = await vendor_with_invoices(
        o, team, "Alpha Steels", "29AAGCB7383J1Z4", (S.APPROVED, "50.00"), (S.NEEDS_REVIEW, "1.00")
    )
    c, s = team["ADMIN"]
    for who in ("APPROVER", "UPLOADER"):
        assert (
            await team[who][0].post(
                f"/api/vendors/{dupe}/merge", json={"into": keep}, headers=bearer(team[who][1])
            )
        ).status_code == 403
    assert (
        await c.post(f"/api/vendors/{dupe}/merge", json={"into": dupe}, headers=bearer(s))
    ).status_code == 422
    assert (
        await c.post(
            f"/api/vendors/{dupe}/merge", json={"into": str(uuid.uuid4())}, headers=bearer(s)
        )
    ).status_code == 404
    r = await c.post(f"/api/vendors/{dupe}/merge", json={"into": keep}, headers=bearer(s))
    assert r.status_code == 200 and r.json()["data"]["id"] == keep
    assert r.json()["data"]["invoice_count"] == 3 and D(r.json()["data"]["total_spend"]) == D(
        "150.00"
    )
    names = [
        v["name"] for v in (await c.get("/api/vendors", headers=bearer(s))).json()["data"]["items"]
    ]
    assert names == ["Alpha Steel"]
    assert (await c.get(f"/api/vendors/{dupe}", headers=bearer(s))).status_code == 404
    assert (
        await c.post(f"/api/vendors/{dupe}/merge", json={"into": keep}, headers=bearer(s))
    ).status_code == 404
    assert [
        v["id"]
        for v in (await c.get("/api/invoices/vendors", headers=bearer(s))).json()["data"]["items"]
    ] == [keep]
    # a later invoice with the old GSTIN lands on the survivor, not a revived duplicate
    assert await ensure_vendor_for(o, "Alpha Steels", "29AAGCB7383J1Z4") == keep
    async with _sessionmaker()() as ses:
        assert (
            len(list(await ses.scalars(select(Vendor)))) == 2
        )  # the merged one stays as a redirect
        assert (
            len(
                list(await ses.scalars(select(Invoice).where(Invoice.vendor_id == uuid.UUID(keep))))
            )
            == 3
        )
    merged = next(r for r in await audit(c, s, "&action=vendor.merged"))
    assert merged["changes"]["merged_into"] == {"before": None, "after": "Alpha Steel"}
    assert merged["changes"]["invoices_moved"]["after"] == 2


async def test_vendor_isolation_between_organizations(team: Team, make_client: Maker) -> None:
    vid = await vendor_with_invoices(
        team["ADMIN"][1], team, "Alpha Steel", "27AAPFU0939F1ZV", (S.PAID, "100.00")
    )
    other = await make_client()
    stranger = await signup(other, "x@other.com", "Other Co")
    mine = await ensure_vendor_for(
        stranger, "Alpha Steel", "27AAPFU0939F1ZV"
    )  # same GSTIN, other tenant
    assert mine != vid
    assert (await other.get("/api/vendors", headers=bearer(stranger))).json()["data"]["total"] == 1
    assert (await other.get(f"/api/vendors/{vid}", headers=bearer(stranger))).status_code == 404
    assert (
        await other.patch(f"/api/vendors/{vid}", json={"name": "Hijack"}, headers=bearer(stranger))
    ).status_code == 404
    assert (
        await other.post(f"/api/vendors/{vid}/merge", json={"into": mine}, headers=bearer(stranger))
    ).status_code == 404
    assert (
        await other.post(f"/api/vendors/{mine}/merge", json={"into": vid}, headers=bearer(stranger))
    ).status_code == 404
    assert (
        await team["ADMIN"][0].get(f"/api/vendors/{vid}", headers=bearer(team["ADMIN"][1]))
    ).json()["data"]["name"] == "Alpha Steel"
    assert (await other.get("/api/vendors")).status_code == 401
