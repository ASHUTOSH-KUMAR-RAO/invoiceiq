"""Approval workflow: state machine, rules, separation of duties, payments, due dates."""

# ruff: noqa: F811  (pytest fixtures are imported and then taken as parameters)

import uuid
from datetime import timedelta
from decimal import Decimal as D
from typing import Any

import pytest
from httpx import AsyncClient

from app.core.errors import AppError
from app.db.session import _sessionmaker
from app.models import (
    Document,
    DocumentStatus,
    Invoice,
    InvoiceStatus,
)
from app.services.invoices import flow, rules_config
from app.services.invoices.review import today_ist
from tests.conftest import Maker, bearer, signup
from tests.test_workspace import invite_and_join, team  # noqa: F401  (fixture)

S = InvoiceStatus
Session = dict[str, Any]
Team = dict[str, tuple[AsyncClient, Session]]


def uid(session: dict[str, Any]) -> str:
    return str(session["me"]["user"]["id"])


async def mk(
    owner: dict[str, Any],
    *,
    status: InvoiceStatus = S.READY_FOR_APPROVAL,
    total: str | None = "1000.00",
    reviewer: dict[str, Any] | None = None,
    due: Any = None,
    number: str | None = None,
    vendor: str = "Sharma Hardware",
    vendor_id: uuid.UUID | None = None,
) -> str:
    """An invoice uploaded by `owner`, placed in `status` (see test_invoices for extraction)."""
    org = uuid.UUID(owner["me"]["active_organization"]["id"])
    async with _sessionmaker()() as s:
        doc = Document(
            organization_id=org,
            uploaded_by=uuid.UUID(uid(owner)),
            original_filename="inv.pdf",
            content_type="application/pdf",
            size_bytes=10,
            sha256=uuid.uuid4().hex * 2,
            page_count=1,
            storage_key="x/y.pdf",
            status=DocumentStatus.OCR_DONE,
        )
        s.add(doc)
        await s.flush()
        s.add(
            Invoice(
                id=doc.id,
                organization_id=org,
                status=status,
                vendor_name=vendor,
                vendor_id=vendor_id,
                invoice_number=number or f"INV-{uuid.uuid4().hex[:6]}",
                total=D(total) if total else None,
                due_date=due,
                reviewed_by=uuid.UUID(uid(reviewer)) if reviewer else None,
            )
        )
        await s.commit()
        return str(doc.id)


async def act(
    c: AsyncClient, s: dict[str, Any], inv: str, action: str, body: dict[str, Any] | None = None
) -> Any:
    return await c.post(f"/api/invoices/{inv}/{action}", json=body or {}, headers=bearer(s))


async def detail(c: AsyncClient, s: dict[str, Any], inv: str) -> dict[str, Any]:
    r = await c.get(f"/api/invoices/{inv}", headers=bearer(s))
    assert r.status_code == 200, r.text
    data: dict[str, Any] = r.json()["data"]
    return data


async def pending(t: Team, total: str = "1000.00") -> str:
    """Uploaded by the uploader, reviewed by the approver, submitted: waiting for approval."""
    inv = await mk(t["UPLOADER"][1], total=total, reviewer=t["APPROVER"][1])
    r = await act(*t["UPLOADER"], inv, "submit")
    assert r.status_code == 200, r.text
    return inv


# ───────────────────────── state machine ─────────────────────────
ALL = list(InvoiceStatus)


@pytest.mark.parametrize("src", ALL)
@pytest.mark.parametrize("dst", ALL)
def test_every_transition_pair_is_either_allowed_or_rejected(src: S, dst: S) -> None:
    inv = Invoice(status=src)
    if dst in flow.TRANSITIONS[src]:
        flow.check(inv, dst)
    else:
        with pytest.raises(AppError) as e:
            flow.check(inv, dst)
        assert e.value.code == "invalid_transition" and e.value.status_code == 409


def test_the_documented_happy_path_and_side_branches_exist() -> None:
    t = flow.TRANSITIONS
    assert S.READY_FOR_APPROVAL in t[S.NEEDS_REVIEW]
    assert S.PENDING_APPROVAL in t[S.READY_FOR_APPROVAL]
    assert {S.APPROVED, S.REJECTED, S.ON_HOLD} <= t[S.PENDING_APPROVAL]
    assert S.PAID in t[S.APPROVED] and not t[S.PAID]
    assert t[S.REJECTED] == {S.NEEDS_REVIEW}
    assert S.READY_FOR_APPROVAL in t[S.ON_HOLD]


async def test_full_lifecycle_records_who_when_and_why(team: Team) -> None:
    inv = await mk(team["UPLOADER"][1], reviewer=team["APPROVER"][1])
    assert (
        await act(*team["UPLOADER"], inv, "submit", {"note": "Please check"})
    ).status_code == 200
    r = await act(*team["ADMIN"], inv, "approve", {"note": "Looks right"})
    assert r.status_code == 200 and r.json()["data"]["status"] == "APPROVED"
    paid = await act(
        *team["ADMIN"],
        inv,
        "pay",
        {"payment_date": today_ist().isoformat(), "method": "NEFT", "reference": "UTR123"},
    )
    assert paid.status_code == 200
    d = paid.json()["data"]
    assert d["status"] == "PAID"
    assert [(e["action"], e["to_status"]) for e in d["workflow"]["timeline"]] == [
        ("submit", "PENDING_APPROVAL"),
        ("approve", "APPROVED"),
        ("pay", "PAID"),
    ]
    first, second = d["workflow"]["timeline"][:2]
    assert first["actor_name"] == "Uploader" and first["note"] == "Please check"
    assert second["note"] == "Looks right" and second["created_at"]


@pytest.mark.parametrize(
    ("status", "action", "body"),
    [
        (S.NEEDS_REVIEW, "submit", {}),
        (S.READY_FOR_APPROVAL, "approve", {}),
        (S.READY_FOR_APPROVAL, "reject", {"reason": "nope"}),
        (S.APPROVED, "reject", {"reason": "nope"}),
        (
            S.PENDING_APPROVAL,
            "pay",
            {"payment_date": "2026-01-01", "method": "UPI", "reference": "r"},
        ),
        (S.PAID, "hold", {"reason": "why"}),
        (S.PENDING_APPROVAL, "release", {}),
        (S.APPROVED, "reopen", {}),
        (S.PENDING_APPROVAL, "submit", {}),
    ],
)
async def test_invalid_transitions_are_409(
    team: Team, status: S, action: str, body: dict[str, Any]
) -> None:
    inv = await mk(team["UPLOADER"][1], status=status, reviewer=team["APPROVER"][1])
    r = await act(*team["ADMIN"], inv, action, body)
    assert r.status_code == 409 and r.json()["error"]["code"] == "invalid_transition", r.text


async def test_submit_needs_a_reviewer_and_a_total(team: Team) -> None:
    unreviewed = await mk(team["UPLOADER"][1])
    r = await act(*team["UPLOADER"], unreviewed, "submit")
    assert r.status_code == 409 and r.json()["error"]["code"] == "not_reviewed"
    no_total = await mk(team["UPLOADER"][1], total=None, reviewer=team["APPROVER"][1])
    r = await act(*team["UPLOADER"], no_total, "submit")
    assert r.json()["error"]["code"] == "no_total"
    actions = (await detail(*team["UPLOADER"], unreviewed))["workflow"]["actions"]
    assert actions["submit"] == {
        "allowed": False,
        "reason": "Mark this invoice as reviewed before submitting it.",
    }


async def test_a_submitted_invoice_is_frozen_until_rejected_or_released(team: Team) -> None:
    inv = await pending(team)
    c, s = team["APPROVER"]
    r = await c.patch(f"/api/invoices/{inv}", json={"vendor_name": "Other"}, headers=bearer(s))
    assert r.status_code == 409 and r.json()["error"]["code"] == "locked"
    assert (await c.post(f"/api/invoices/{inv}/re-extract", headers=bearer(s))).status_code == 409
    assert (await act(c, s, inv, "mark-reviewed")).status_code == 409


async def test_hold_and_release_return_to_ready_and_clear_approvals(team: Team) -> None:
    inv = await pending(team)
    assert (await act(*team["ADMIN"], inv, "approve")).json()["data"]["status"] == "APPROVED"
    assert (await act(*team["ADMIN"], inv, "hold")).status_code == 422  # reason is required
    r = await act(*team["ADMIN"], inv, "hold", {"reason": "Disputed amount"})
    assert r.json()["data"]["status"] == "ON_HOLD"
    d = (await act(*team["ADMIN"], inv, "release", {"note": "Resolved"})).json()["data"]
    assert d["status"] == "READY_FOR_APPROVAL"
    assert (await act(*team["UPLOADER"], inv, "submit")).status_code == 200
    d = await detail(*team["ADMIN"], inv)
    assert d["workflow"]["approvals"] == [] and d["approvals_given"] == 0  # a fresh round
    assert (await act(*team["UPLOADER"], inv, "hold", {"reason": "mine"})).status_code == 403


# ───────────────────────── approval rules ─────────────────────────
async def test_default_thresholds(team: Team) -> None:
    low = await pending(team, "50000.00")
    high = await pending(team, "50000.01")
    a = await detail(*team["ADMIN"], low)
    b = await detail(*team["ADMIN"], high)
    assert (a["approvals_required"], a["workflow"]["admin_required"]) == (1, False)
    assert (b["approvals_required"], b["workflow"]["admin_required"]) == (2, True)


async def test_high_value_needs_two_approvals_including_an_admin(
    team: Team, make_client: Maker
) -> None:
    second_c, second = await invite_and_join(
        *team["ADMIN"], make_client, "app2@acme.com", "APPROVER"
    )
    inv = await pending(team, "80000.00")
    r = await act(*team["ADMIN"], inv, "approve", {"note": "first"})
    assert r.json()["data"]["status"] == "PENDING_APPROVAL"
    assert r.json()["data"]["approvals_given"] == 1
    again = await act(*team["ADMIN"], inv, "approve")
    assert again.status_code == 409 and again.json()["error"]["code"] == "already_approved"
    r = await act(second_c, second, inv, "approve")  # the second signature completes it
    assert r.json()["data"]["status"] == "APPROVED"
    assert [a["role"] for a in r.json()["data"]["workflow"]["approvals"]] == ["ADMIN", "APPROVER"]


async def test_the_final_approval_must_be_an_admin_when_none_has_signed(
    team: Team, make_client: Maker
) -> None:
    c2, s2 = await invite_and_join(*team["ADMIN"], make_client, "app2@acme.com", "APPROVER")
    c3, s3 = await invite_and_join(*team["ADMIN"], make_client, "app3@acme.com", "APPROVER")
    inv = await pending(team, "80000.00")
    assert (await act(c2, s2, inv, "approve")).json()["data"]["status"] == "PENDING_APPROVAL"
    blocked = await act(c3, s3, inv, "approve")  # the last slot is reserved for an admin
    assert blocked.status_code == 403 and blocked.json()["error"]["code"] == "admin_needed"
    assert (await act(*team["ADMIN"], inv, "approve")).json()["data"]["status"] == "APPROVED"


async def test_custom_tiers_are_used_and_validated(team: Team) -> None:
    c, s = team["ADMIN"]
    tiers = [
        {"max_amount": "10000", "approvals": 1, "require_admin": False},
        {"max_amount": "100000", "approvals": 2, "require_admin": False},
        {"max_amount": None, "approvals": 3, "require_admin": True},
    ]
    assert (
        await c.put("/api/settings/approval-rules", json={"tiers": tiers}, headers=bearer(s))
    ).status_code == 200
    got = (await c.get("/api/settings/approval-rules", headers=bearer(s))).json()["data"]
    assert got["is_default"] is False and len(got["tiers"]) == 3
    mid = await pending(team, "60000.00")
    assert (await detail(c, s, mid))["approvals_required"] == 2
    for bad in (
        [
            {"max_amount": "5", "approvals": 1},
            {"max_amount": "5", "approvals": 2},
            {"approvals": 3},
        ],
        [{"max_amount": "5", "approvals": 1}],
        [{"approvals": 1}, {"approvals": 2}],
        [{"max_amount": "5", "approvals": 0}, {"approvals": 1}],
    ):
        assert (
            await c.put("/api/settings/approval-rules", json={"tiers": bad}, headers=bearer(s))
        ).status_code == 422


async def test_only_admins_change_rules_but_everyone_can_read_them(team: Team) -> None:
    body = {"tiers": [{"approvals": 1}]}
    for role in ("APPROVER", "UPLOADER"):
        c, s = team[role]
        assert (
            await c.put("/api/settings/approval-rules", json=body, headers=bearer(s))
        ).status_code == 403
        got = (await c.get("/api/settings/approval-rules", headers=bearer(s))).json()["data"]
        assert got["is_default"] is True


def test_tier_boundaries() -> None:
    tiers = list(rules_config.DEFAULT_TIERS)
    assert rules_config.pick(tiers, D("50000")).approvals == 1
    assert rules_config.pick(tiers, D("50000.01")).require_admin is True


# ───────────────────────── separation of duties ─────────────────────────
async def test_uploader_and_reviewer_cannot_approve_their_own_invoice(team: Team) -> None:
    # The approver uploaded it and the admin reviewed it: neither may approve it.
    inv = await mk(team["APPROVER"][1], reviewer=team["ADMIN"][1])
    assert (await act(*team["APPROVER"], inv, "submit")).status_code == 200
    for who, why in (("APPROVER", "uploaded"), ("ADMIN", "reviewed")):
        r = await act(*team[who], inv, "approve")
        assert r.status_code == 403 and r.json()["error"]["code"] == "separation_of_duties"
        assert why in r.json()["message"]
        reason = (await detail(*team[who], inv))["workflow"]["actions"]["approve"]["reason"]
        assert why in reason
    assert (await act(*team["UPLOADER"], inv, "approve")).status_code == 403


async def test_reject_requires_a_reason_and_approve_a_note_is_optional(team: Team) -> None:
    inv = await pending(team)
    for body in ({}, {"reason": ""}, {"reason": "  "}, {"reason": "no"}):
        assert (await act(*team["ADMIN"], inv, "reject", body)).status_code == 422
    r = await act(*team["ADMIN"], inv, "reject", {"reason": "Wrong GSTIN"})
    assert r.json()["data"]["status"] == "REJECTED"
    last = r.json()["data"]["workflow"]["timeline"][-1]
    assert (last["action"], last["note"]) == ("reject", "Wrong GSTIN")
    ok = await pending(team)
    assert (await act(*team["ADMIN"], ok, "approve")).status_code == 200  # no note given


async def test_rejected_invoices_return_to_review_when_fixed_and_start_a_new_round(
    team: Team,
) -> None:
    inv = await pending(team)
    await act(*team["ADMIN"], inv, "reject", {"reason": "Wrong total"})
    c, s = team["UPLOADER"]
    r = await c.patch(f"/api/invoices/{inv}", json={"invoice_number": "FIXED-1"}, headers=bearer(s))
    assert r.status_code == 200 and r.json()["data"]["status"] == "NEEDS_REVIEW"
    assert [e["action"] for e in r.json()["data"]["workflow"]["timeline"]][-1] == "reopen"
    # reopen without editing is also possible
    inv2 = await pending(team)
    await act(*team["ADMIN"], inv2, "reject", {"reason": "Duplicate"})
    assert (await act(c, s, inv2, "reopen")).json()["data"]["status"] == "NEEDS_REVIEW"


async def test_bulk_approve_is_partial_and_checks_each_invoice(team: Team) -> None:
    good = await pending(team)
    own = await mk(team["ADMIN"][1], reviewer=team["APPROVER"][1])  # admin uploaded it
    await act(*team["APPROVER"], own, "submit")
    not_pending = await mk(team["UPLOADER"][1], reviewer=team["APPROVER"][1])
    missing = str(uuid.uuid4())
    c, s = team["ADMIN"]
    r = await c.post(
        "/api/invoices/bulk-approve",
        json={"ids": [good, own, not_pending, missing]},
        headers=bearer(s),
    )
    assert r.status_code == 200 and r.json()["message"] == "Approved 1 of 4."
    res = {x["id"]: x for x in r.json()["data"]["results"]}
    assert res[good]["ok"] and res[good]["status"] == "APPROVED"
    assert res[own]["code"] == "separation_of_duties" and not res[own]["ok"]
    assert res[not_pending]["code"] == "invalid_transition"
    assert res[missing]["code"] == "not_found"
    assert (await detail(c, s, good))["status"] == "APPROVED"  # earlier failures didn't undo it
    up, ups = team["UPLOADER"]
    assert (
        await up.post("/api/invoices/bulk-approve", json={"ids": [good]}, headers=bearer(ups))
    ).status_code == 403


async def test_inbox_lists_what_i_may_approve_soonest_due_first(team: Team) -> None:
    later = await mk(
        team["UPLOADER"][1], reviewer=team["APPROVER"][1], due=today_ist() + timedelta(days=9)
    )
    sooner = await mk(
        team["UPLOADER"][1], reviewer=team["APPROVER"][1], due=today_ist() + timedelta(days=2)
    )
    nodue = await mk(team["UPLOADER"][1], reviewer=team["APPROVER"][1])
    mine = await mk(team["ADMIN"][1], reviewer=team["APPROVER"][1], due=today_ist())
    for i in (later, sooner, nodue, mine):
        await act(*team["ADMIN" if i == mine else "UPLOADER"], i, "submit")
    c, s = team["ADMIN"]
    ids = [
        x["id"]
        for x in (await c.get("/api/invoices/inbox", headers=bearer(s))).json()["data"]["items"]
    ]
    assert ids == [sooner, later, nodue]  # not `mine` (admin uploaded it); no-due-date last
    up, ups = team["UPLOADER"]
    assert (await up.get("/api/invoices/inbox", headers=bearer(ups))).json()["data"]["items"] == []


# ───────────────────────── payments ─────────────────────────
async def approved(t: Team) -> str:
    inv = await pending(t)
    await act(*t["ADMIN"], inv, "approve")
    return inv


async def test_paying_needs_an_admin_valid_details_and_an_approved_invoice(team: Team) -> None:
    inv = await approved(team)
    good = {"payment_date": today_ist().isoformat(), "method": "RTGS", "reference": "R-9"}
    for who in ("APPROVER", "UPLOADER"):
        assert (await act(*team[who], inv, "pay", good)).status_code == 403
    for bad in (
        {**good, "method": "BITCOIN"},
        {**good, "reference": ""},
        {k: v for k, v in good.items() if k != "reference"},
        {**good, "payment_date": "not-a-date"},
    ):
        assert (await act(*team["ADMIN"], inv, "pay", bad)).status_code == 422
    future = (today_ist() + timedelta(days=2)).isoformat()
    r = await act(*team["ADMIN"], inv, "pay", {**good, "payment_date": future})
    assert r.status_code == 422 and r.json()["error"]["code"] == "bad_payment_date"
    for method in ("NEFT", "RTGS", "UPI", "CHEQUE", "OTHER"):
        other = await approved(team)
        r = await act(*team["ADMIN"], other, "pay", {**good, "method": method})
        d = r.json()["data"]
        assert d["status"] == "PAID" and d["workflow"]["payment_method"] == method
        assert d["workflow"]["payment_reference"] == "R-9" and d["paid_on"] == good["payment_date"]
    assert (await act(*team["ADMIN"], other, "pay", good)).status_code == 409  # not paid twice


# ───────────────────────── due dates ─────────────────────────
async def test_overdue_and_due_soon_flags_filters_and_sorting(team: Team) -> None:
    today, up = today_ist(), team["UPLOADER"][1]
    late = await mk(up, due=today - timedelta(days=3))
    soon = await mk(up, due=today + timedelta(days=7))
    far = await mk(up, due=today + timedelta(days=8))
    none = await mk(up)
    paid_late = await mk(up, status=S.PAID, due=today - timedelta(days=30))
    c, s = team["ADMIN"]
    items = {
        i["id"]: i
        for i in (await c.get("/api/invoices?limit=50", headers=bearer(s))).json()["data"]["items"]
    }
    assert (items[late]["overdue"], items[late]["days_to_due"]) == (True, -3)
    assert (items[soon]["due_soon"], items[soon]["overdue"]) == (True, False)
    assert (items[far]["due_soon"], items[far]["days_to_due"]) == (False, 8)
    assert items[none]["days_to_due"] is None and items[paid_late]["overdue"] is False

    async def ids(q: str) -> list[str]:
        r = await c.get(f"/api/invoices?{q}", headers=bearer(s))
        return [i["id"] for i in r.json()["data"]["items"]]

    assert await ids("due=overdue") == [late]
    assert await ids("due=soon") == [soon]
    assert await ids("sort=due&limit=50") == [paid_late, late, soon, far, none]
    # paging through the due-date order, nulls last, never repeats or skips
    seen: list[str] = []
    cursor = ""
    for _ in range(5):
        r = (await c.get(f"/api/invoices?sort=due&limit=2{cursor}", headers=bearer(s))).json()[
            "data"
        ]
        seen += [i["id"] for i in r["items"]]
        if not r["next_cursor"]:
            break
        cursor = f"&cursor={r['next_cursor']}"
    assert seen == [paid_late, late, soon, far, none]


async def test_rbac_and_cross_org_isolation_for_workflow(team: Team, make_client: Maker) -> None:
    inv = await pending(team)
    other = await make_client()
    stranger = await signup(other, "x@other.com", "Other Co")
    for action, body in (
        ("approve", {}),
        ("reject", {"reason": "nope nope"}),
        ("hold", {"reason": "nope nope"}),
        ("submit", {}),
        ("release", {}),
        ("reopen", {}),
        ("pay", {"payment_date": "2026-01-01", "method": "UPI", "reference": "r"}),
    ):
        assert (await act(other, stranger, inv, action, body)).status_code == 404, action
    assert (await other.get(f"/api/invoices/{inv}", headers=bearer(stranger))).status_code == 404
    b = await other.post(
        "/api/invoices/bulk-approve", json={"ids": [inv]}, headers=bearer(stranger)
    )
    assert b.json()["data"]["results"][0]["code"] == "not_found"
    assert (await detail(*team["ADMIN"], inv))["status"] == "PENDING_APPROVAL"
    assert (await act(*team["UPLOADER"], inv, "approve")).status_code == 403
    assert (await act(*team["UPLOADER"], inv, "reject", {"reason": "not mine"})).status_code == 403
