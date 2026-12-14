# ruff: noqa: F811  (pytest fixtures are imported and then taken as parameters)
import uuid
from datetime import timedelta
from decimal import Decimal as D
from typing import Any

from httpx import AsyncClient
from sqlalchemy import update

from app.db.session import _sessionmaker
from app.models import Invoice, InvoiceStatus
from app.services.analytics import cache
from app.services.invoices.review import today_ist
from app.services.invoices.schema import HEADER_FIELDS
from tests.conftest import Maker, bearer, signup
from tests.seed6 import GSTIN2, add_invoice, seed
from tests.test_workspace import team  # noqa: F401  (fixture)

RANGE = {"date_from": "2026-09-01", "date_to": "2026-11-30"}


def org_of(s: dict[str, Any]) -> uuid.UUID:
    return uuid.UUID(s["me"]["active_organization"]["id"])


async def overview(c: AsyncClient, s: dict[str, Any], **params: str) -> dict[str, Any]:
    r = await c.get("/api/analytics/overview", params=params or RANGE, headers=bearer(s))
    assert r.status_code == 200, r.text
    data: dict[str, Any] = r.json()["data"]
    return data


async def test_every_metric_matches_the_hand_computed_numbers(client: AsyncClient) -> None:
    s = await signup(client)
    await seed(org_of(s))
    o = await overview(client, s)
    today = today_ist()
    t = o["totals"]
    assert t["processed"] == 7 and t["processed_prev"] == 1
    assert D(t["spend"]) == D("4838.00") and D(t["spend_prev"]) == D("250.00")
    assert (D(t["pending_amount"]), t["pending_count"]) == (D("500.00"), 1)
    assert (D(t["overdue_amount"]), t["overdue_count"]) == (D("1180.00"), 1)
    assert (D(t["paid_this_month"]), t["paid_this_month_count"]) == (D("250.00"), 1)

    assert [(m["month"], D(m["amount"]), m["count"]) for m in o["spend_over_time"]] == [
        ("2026-09", D("1180.00"), 1),
        ("2026-10", D("2360.00"), 1),
        ("2026-11", D("1298.00"), 2),
    ]
    assert [(v["name"], D(v["amount"]), v["count"]) for v in o["top_vendors"]] == [
        ("Vendor 1", D("3540.00"), 2),
        ("Vendor 2", D("1180.00"), 1),
        ("Vendor 3", D("118.00"), 1),
    ]
    funnel = {f["status"]: (f["count"], D(f["amount"])) for f in o["funnel"]}
    assert funnel["NEEDS_REVIEW"] == (1, D("300.00")) and funnel["PENDING_APPROVAL"] == (
        1,
        D("500.00"),
    )
    assert funnel["APPROVED"] == (3, D("2478.00")) and funnel["PAID"] == (1, D("2360.00"))
    assert funnel["REJECTED"] == (1, D("700.00")) and funnel["ON_HOLD"] == (0, D("0.00"))

    weeks = o["upcoming"]
    assert len(weeks) == 5 and weeks[0]["start"] == today.isoformat()
    assert (D(weeks[0]["pending"]), weeks[0]["count"]) == (D("500.00"), 1)
    assert D(weeks[1]["approved"]) == D("1180.00") and D(weeks[4]["approved"]) == D("118.00")
    assert weeks[4]["end"] == (today + timedelta(days=29)).isoformat()

    assert o["approval_cycle"] == {"sample": 3, "median_hours": 20.0, "p90_hours": 36.0}
    assert o["time_to_pay"] == {"sample": 1, "median_hours": 30.0, "p90_hours": 30.0}

    ai = o["ai_quality"]
    assert (ai["extracted"], ai["ai_count"], ai["rules_count"], ai["fallback_count"]) == (
        4,
        2,
        2,
        1,
    )
    assert ai["auto_extracted_pct"] == round(100 * (1 - 3 / (4 * len(HEADER_FIELDS))), 1)  # 95.8
    assert len(HEADER_FIELDS) == 18
    assert ai["most_corrected"] == [
        {"field": "total", "count": 2},
        {"field": "vendor_name", "count": 1},
    ]

    assert o["issues"] == [
        {"code": "TOTAL_MISMATCH", "severity": "ERROR", "count": 2},
        {"code": "DUPLICATE_INVOICE", "severity": "WARNING", "count": 1},
    ]
    d = o["duplicates"]
    assert (d["caught"], D(d["caught_amount"]), D(d["saved_amount"])) == (
        1,
        D("700.00"),
        D("700.00"),
    )


async def test_date_range_edges_are_inclusive(client: AsyncClient) -> None:
    s = await signup(client)
    await seed(org_of(s))
    one_day = await overview(client, s, date_from="2026-11-02", date_to="2026-11-02")
    assert one_day["totals"]["processed"] == 1 and D(one_day["totals"]["spend"]) == D("1180.00")
    before = await overview(client, s, date_from="2026-11-03", date_to="2026-11-09")
    assert before["totals"]["processed"] == 0 and D(before["totals"]["spend"]) == 0
    assert before["approval_cycle"]["median_hours"] is None
    assert before["ai_quality"]["auto_extracted_pct"] is None
    last = await overview(client, s, date_from="2026-11-21", date_to="2026-11-21")
    assert last["totals"]["processed"] == 1  # G, on the last day
    bad = await client.get(
        "/api/analytics/overview",
        headers=bearer(s),
        params={"date_from": "2026-12-01", "date_to": "2026-11-01"},
    )
    assert bad.status_code == 422


async def test_empty_workspace_returns_zeros(client: AsyncClient) -> None:
    s = await signup(client)
    o = await overview(client, s)
    assert o["totals"]["processed"] == 0 and D(o["totals"]["spend"]) == 0
    assert o["top_vendors"] == [] and len(o["spend_over_time"]) == 3


async def test_more_than_ten_vendors_are_grouped_as_others(client: AsyncClient) -> None:
    s = await signup(client)
    org = org_of(s)
    for i in range(12):
        await add_invoice(
            org,
            status=InvoiceStatus.PAID,
            day=today_ist(),
            vendor=f"V{i:02d}",
            total=f"{100 + i}.00",
        )
    o = await overview(
        client, s, date_from=today_ist().isoformat(), date_to=today_ist().isoformat()
    )
    assert len(o["top_vendors"]) == 11
    assert o["top_vendors"][-1]["name"] == "Others (2)" and D(o["top_vendors"][-1]["amount"]) == D(
        "201.00"
    )


async def test_cache_serves_then_clears_on_any_invoice_change(client: AsyncClient) -> None:
    s = await signup(client)
    org = org_of(s)
    ids = await seed(org)
    first = await overview(client, s)
    assert any(k[0] == org for k in cache._store)  # noqa: SLF001  (a hit is stored)
    # ORM change (attribute set, flush, commit)
    async with _sessionmaker()() as db:
        inv = await db.get(Invoice, ids["C"])
        assert inv is not None
        inv.status = InvoiceStatus.APPROVED
        await db.commit()
    second = await overview(client, s)
    assert D(second["totals"]["spend"]) == D(first["totals"]["spend"]) + D("500.00")
    assert D(second["totals"]["pending_amount"]) == 0
    # bulk UPDATE statement
    async with _sessionmaker()() as db:
        await db.execute(
            update(Invoice).where(Invoice.id == ids["F"]).values(status=InvoiceStatus.PAID)
        )
        await db.commit()
    third = await overview(client, s)
    assert D(third["totals"]["spend"]) == D(second["totals"]["spend"]) + D("300.00")


async def test_cache_is_per_organization(client: AsyncClient, make_client: Maker) -> None:
    a = await signup(client)
    await seed(org_of(a))
    other = await make_client()
    b = await signup(other, "b@other.com", "Other Co")
    assert (await overview(client, a))["totals"]["processed"] == 7
    assert (await overview(other, b))["totals"]["processed"] == 0
    assert D((await overview(other, b))["totals"]["spend"]) == 0


# ───────────────────────── GST report ─────────────────────────
async def test_gst_report_totals_and_exclusions(client: AsyncClient) -> None:
    s = await signup(client)
    await seed(org_of(s))
    r = await client.get("/api/analytics/gst", params={"month": "2026-11"}, headers=bearer(s))
    g = r.json()["data"]
    t = g["totals"]
    assert (
        D(t["taxable"]),
        D(t["cgst"]),
        D(t["sgst"]),
        D(t["igst"]),
        D(t["cess"]),
        t["count"],
    ) == (D("1000.00"), D("90.00"), D("90.00"), D("0"), D("0"), 1)
    assert [v["key"] for v in g["vendors"]] == [f"Vendor 2 ({GSTIN2})"]
    assert g["rates"] == [{"rate": "18%", "taxable": "1000.00", "tax": "180.00"}]
    assert [(e["vendor_gstin"], e["reason"]) for e in g["excluded"]] == [
        ("27INVALID", "GSTIN format is invalid")
    ]
    assert D(g["excluded"][0]["total"]) == D("118.00")

    oct_ = (
        await client.get("/api/analytics/gst", params={"month": "2026-10"}, headers=bearer(s))
    ).json()["data"]
    assert D(oct_["totals"]["igst"]) == D("360.00")  # B (paid) counts, C (pending) does not
    assert oct_["totals"]["count"] == 1 and oct_["excluded"] == []


async def test_gst_month_validation_and_empty_month(client: AsyncClient) -> None:
    s = await signup(client)
    assert (
        await client.get("/api/analytics/gst", params={"month": "2026-13"}, headers=bearer(s))
    ).status_code == 422
    empty = (
        await client.get("/api/analytics/gst", params={"month": "2026-01"}, headers=bearer(s))
    ).json()["data"]
    assert empty["totals"]["count"] == 0 and empty["vendors"] == [] and empty["rates"] == []


# ───────────────────────── RBAC and isolation ─────────────────────────
async def test_roles_and_cross_org_isolation(team: dict[str, Any], make_client: Maker) -> None:
    ac, admin = team["ADMIN"]
    await seed(org_of(admin))
    for role in ("ADMIN", "APPROVER", "UPLOADER"):
        c, s = team[role]
        assert (await c.get("/api/analytics/overview", headers=bearer(s))).status_code == 200
    up, up_s = team["UPLOADER"]
    for path in (
        "/api/analytics/gst?month=2026-11",
        "/api/exports/invoices.csv",
        "/api/exports/invoices.xlsx",
        "/api/exports/tally.xml",
        "/api/exports/gst.xlsx?month=2026-11",
        "/api/settings/tally",
    ):
        assert (await up.get(path, headers=bearer(up_s))).status_code == 403, path
    appr, appr_s = team["APPROVER"]
    assert (await appr.get("/api/exports/invoices.csv", headers=bearer(appr_s))).status_code == 200
    # unauthenticated
    anon = await make_client()
    assert (await anon.get("/api/analytics/overview")).status_code == 401
    # another workspace sees none of it
    oc = await make_client()
    other = await signup(oc, "x@other.com", "Other Co")
    csv = (await oc.get("/api/exports/invoices.csv", headers=bearer(other))).text
    assert csv.strip().count("\n") == 0  # header only
    gst = (
        await oc.get("/api/analytics/gst", params={"month": "2026-11"}, headers=bearer(other))
    ).json()["data"]
    assert gst["totals"]["count"] == 0 and gst["excluded"] == []
