# ruff: noqa: F811  (pytest fixtures are imported and then taken as parameters)
import csv
import io
import xml.etree.ElementTree as ET
from decimal import Decimal as D
from typing import Any

from httpx import AsyncClient
from openpyxl import load_workbook
from sqlalchemy import text

from app.db.session import _sessionmaker
from app.models import InvoiceStatus
from tests.conftest import Maker, bearer, signup
from tests.seed6 import add_invoice, seed
from tests.test_analytics import org_of
from tests.test_workspace import team  # noqa: F401  (fixture)


async def audit_actions() -> list[str]:
    async with _sessionmaker()() as s:
        rows = await s.execute(
            text("select action from audit_logs where action like 'export.%' order by created_at")
        )
        return [r[0] for r in rows]


def rows_of(body: str) -> list[dict[str, str]]:
    return list(csv.DictReader(io.StringIO(body.lstrip("﻿"))))


async def test_csv_export_respects_filters_and_is_audited(client: AsyncClient) -> None:
    s = await signup(client)
    await seed(org_of(s))
    r = await client.get("/api/exports/invoices.csv", headers=bearer(s))
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv")
    assert "attachment" in r.headers["content-disposition"]
    assert len(rows_of(r.text)) == 9
    approved = await client.get(
        "/api/exports/invoices.csv",
        headers=bearer(s),
        params={"status": "APPROVED", "date_from": "2026-09-01", "date_to": "2026-11-30"},
    )
    got = rows_of(approved.text)
    assert len(got) == 3 and {g["Status"] for g in got} == {"APPROVED"}
    assert sum(D(g["Total"]) for g in got) == D("2478.00")
    assert got[0]["Invoice date"] == "2026-09-10"
    assert await audit_actions() == ["export.csv", "export.csv"]


async def test_formula_injection_is_escaped_in_csv_and_excel(client: AsyncClient) -> None:
    s = await signup(client)
    org = org_of(s)
    await add_invoice(
        org,
        status=InvoiceStatus.APPROVED,
        day=None,
        total="10.00",
        vendor='=HYPERLINK("http://evil","x")',
        number="@cmd",
    )
    await add_invoice(
        org, status=InvoiceStatus.APPROVED, day=None, total="11.00", vendor="+1+1", number="-5"
    )
    csv_rows = rows_of((await client.get("/api/exports/invoices.csv", headers=bearer(s))).text)
    assert {r["Vendor"] for r in csv_rows} == {'\'=HYPERLINK("http://evil","x")', "'+1+1"}
    assert {r["Invoice number"] for r in csv_rows} == {"'@cmd", "'-5"}
    wb = load_workbook(
        io.BytesIO((await client.get("/api/exports/invoices.xlsx", headers=bearer(s))).content)
    )
    ws = wb["Invoices"]
    vendors = [ws.cell(row=r, column=4) for r in (2, 3)]
    assert all(c.data_type == "s" and str(c.value).startswith("'") for c in vendors)


async def test_excel_has_the_right_sheets_values_and_formatting(client: AsyncClient) -> None:
    s = await signup(client)
    await seed(org_of(s))
    r = await client.get(
        "/api/exports/invoices.xlsx",
        headers=bearer(s),
        params={"date_from": "2026-09-01", "date_to": "2026-11-30"},
    )
    assert r.status_code == 200 and "spreadsheetml" in r.headers["content-type"]
    wb = load_workbook(io.BytesIO(r.content))
    assert wb.sheetnames == ["Summary", "Invoices", "Line items"]
    inv = wb["Invoices"]
    assert inv.freeze_panes == "A2"
    headers = [c.value for c in inv[1]]
    assert headers[:4] == ["Invoice number", "Invoice date", "Due date", "Vendor"]
    assert inv.max_row == 8  # header + 7 invoices in the range
    total_col = headers.index("Total") + 1
    totals = [inv.cell(row=r, column=total_col) for r in range(2, 9)]
    assert sum(D(str(c.value)) for c in totals) == D("6338.00")
    assert all("##,##0.00" in c.number_format for c in totals)
    assert inv.cell(row=2, column=2).number_format == "dd-mmm-yyyy"
    assert str(inv.cell(row=2, column=2).value)[:10] == "2026-09-10"
    lines = wb["Line items"]
    assert [c.value for c in lines[1]][:4] == ["Invoice number", "Vendor", "Line", "Description"]
    assert lines.max_row == 3 and lines.freeze_panes == "A2"  # two line items (B and D)
    summary = {row[0].value: row[1].value for row in wb["Summary"].iter_rows() if row[0].value}
    assert summary["Invoices"] == 7 and D(str(summary["Total"])) == D("6338.00")
    assert summary["APPROVED"] == 3


async def test_gst_excel_download(client: AsyncClient) -> None:
    s = await signup(client)
    await seed(org_of(s))
    r = await client.get("/api/exports/gst.xlsx", params={"month": "2026-11"}, headers=bearer(s))
    wb = load_workbook(io.BytesIO(r.content))
    assert wb.sheetnames == ["Summary", "Vendor-wise", "Rate-wise", "Excluded"]
    summary = {row[0].value: row[1].value for row in wb["Summary"].iter_rows() if row[0].value}
    assert D(str(summary["CGST"])) == D("90.00") and D(str(summary["Total input tax credit"])) == D(
        "180.00"
    )
    assert wb["Excluded"].cell(row=2, column=3).value == "27INVALID"
    assert (
        await client.get("/api/exports/gst.xlsx", params={"month": "nope"}, headers=bearer(s))
    ).status_code == 422
    assert await audit_actions() == ["export.gst"]


# ───────────────────────── Tally ─────────────────────────
def vouchers(xml: str) -> list[ET.Element]:
    root = ET.fromstring(xml)  # noqa: S314  (our own output)
    return list(root.iter("VOUCHER"))


def amounts(v: ET.Element) -> dict[str, D]:
    return {
        e.findtext("LEDGERNAME") or "": D(e.findtext("AMOUNT") or "0")
        for e in v.findall("ALLLEDGERENTRIES.LIST")
    }


async def test_tally_xml_is_valid_balanced_and_uses_configured_ledgers(client: AsyncClient) -> None:
    s = await signup(client)
    await seed(org_of(s))
    r = await client.get(
        "/api/exports/tally.xml",
        headers=bearer(s),
        params={"date_from": "2026-09-01", "date_to": "2026-11-30"},
    )
    assert r.status_code == 200 and r.headers["content-type"].startswith("application/xml")
    assert r.headers["x-exported-count"] == "4" and r.headers["x-skipped-count"] == "0"
    root = ET.fromstring(r.text)  # noqa: S314
    assert root.tag == "ENVELOPE" and root.findtext("HEADER/TALLYREQUEST") == "Import Data"
    vs = vouchers(r.text)
    assert len(vs) == 4  # A, B, D, E: approved or paid only
    for v in vs:
        assert sum(amounts(v).values()) == 0  # debits = credits
    a = next(
        v
        for v in vs
        if v.findtext("PARTYLEDGERNAME") == "Vendor 1" and v.findtext("DATE") == "20260910"
    )
    assert amounts(a) == {
        "Vendor 1": D("1180.00"),
        "Purchase": D("-1000.00"),
        "Input CGST": D("-90.00"),
        "Input SGST": D("-90.00"),
    }
    assert a.findtext("VOUCHERTYPENAME") == "Purchase"
    b = next(v for v in vs if v.findtext("DATE") == "20261005")
    assert amounts(b)["Input IGST"] == D("-360.00")
    names = {n.text for n in root.iter("NAME") if n.text}
    assert {"Vendor 1", "Vendor 2", "Vendor 3"} <= names  # vendor ledgers are created first

    put = await client.put(
        "/api/settings/tally",
        headers=bearer(s),
        json={
            "company_name": "Acme & Sons",
            "voucher_type": "Purchase GST",
            "purchase_ledger": "Purchases 18%",
            "cgst_ledger": "CGST In",
            "sgst_ledger": "SGST In",
            "igst_ledger": "IGST In",
            "cess_ledger": "Cess In",
            "round_off_ledger": "Rounding",
        },
    )
    assert put.status_code == 200, put.text
    again = await client.get(
        "/api/exports/tally.xml",
        headers=bearer(s),
        params={"date_from": "2026-09-01", "date_to": "2026-09-30"},
    )
    assert "Acme &amp; Sons" in again.text
    (v,) = vouchers(again.text)
    assert amounts(v) == {
        "Vendor 1": D("1180.00"),
        "Purchases 18%": D("-1000.00"),
        "CGST In": D("-90.00"),
        "SGST In": D("-90.00"),
    }
    assert "export.tally" in await audit_actions()


async def test_tally_balances_with_round_off_and_skips_unpostable_invoices(
    client: AsyncClient,
) -> None:
    s = await signup(client)
    org = org_of(s)
    from datetime import date

    await add_invoice(
        org,
        status=InvoiceStatus.APPROVED,
        day=date(2026, 11, 1),
        total="1180.50",
        sub="1000.00",
        cgst="90.00",
        sgst="90.00",
        vendor='A <b> & "Co"',
    )
    await add_invoice(org, status=InvoiceStatus.APPROVED, day=None, total="5.00")
    await add_invoice(org, status=InvoiceStatus.APPROVED, day=date(2026, 11, 2), total=None)
    async with _sessionmaker()() as db:
        await db.execute(text("update invoices set round_off = 0.50 where total = 1180.50"))
        await db.commit()
    r = await client.get("/api/exports/tally.xml", headers=bearer(s))
    assert (r.headers["x-exported-count"], r.headers["x-skipped-count"]) == ("1", "2")
    (v,) = vouchers(r.text)
    amts = amounts(v)
    assert amts['A <b> & "Co"'] == D("1180.50") and amts["Round Off"] == D("-0.50")
    assert amts["Purchase"] == D("-1000.00") and sum(amts.values()) == 0


async def test_tally_settings_validation_and_roles(team: dict[str, Any]) -> None:
    ac, admin = team["ADMIN"]
    base = {
        "company_name": None,
        "voucher_type": "Purchase",
        "purchase_ledger": "Purchase",
        "cgst_ledger": "a",
        "sgst_ledger": "b",
        "igst_ledger": "c",
        "cess_ledger": "d",
        "round_off_ledger": "e",
    }
    first = await ac.get("/api/settings/tally", headers=bearer(admin))
    assert first.json()["data"]["cgst_ledger"] == "Input CGST"  # defaults before anything is saved
    appr, appr_s = team["APPROVER"]
    assert (
        await appr.put("/api/settings/tally", json=base, headers=bearer(appr_s))
    ).status_code == 403
    assert (await appr.get("/api/settings/tally", headers=bearer(appr_s))).status_code == 200
    assert (
        await ac.put(
            "/api/settings/tally", json={**base, "cgst_ledger": "a\u0001b"}, headers=bearer(admin)
        )
    ).status_code == 422
    assert (
        await ac.put("/api/settings/tally", json={**base, "cgst_ledger": ""}, headers=bearer(admin))
    ).status_code == 422
    assert (
        await ac.put("/api/settings/tally", json=base, headers=bearer(admin))
    ).status_code == 200
    assert (await ac.get("/api/settings/tally", headers=bearer(admin))).json()["data"][
        "cgst_ledger"
    ] == "a"


# ───────────────────────── saved views ─────────────────────────
async def test_saved_views_crud_uniqueness_and_ownership(
    team: dict[str, Any], make_client: Maker
) -> None:
    ac, admin = team["ADMIN"]
    body = {
        "name": "Overdue Q3",
        "filters": {"status": "APPROVED", "due": "overdue", "min_amount": "100"},
    }
    r = await ac.post("/api/views", json=body, headers=bearer(admin))
    assert r.status_code == 201, r.text
    view = r.json()["data"]
    assert view["filters"] == {"status": "APPROVED", "due": "overdue", "min_amount": "100"}
    assert (await ac.post("/api/views", json=body, headers=bearer(admin))).status_code == 409
    appr, appr_s = team["APPROVER"]
    # the same name is fine for another user, who can't see or delete mine
    assert (await appr.post("/api/views", json=body, headers=bearer(appr_s))).status_code == 201
    assert [
        v["name"] for v in (await appr.get("/api/views", headers=bearer(appr_s))).json()["data"]
    ] == ["Overdue Q3"]
    mine = (await ac.get("/api/views", headers=bearer(admin))).json()["data"]
    assert [v["id"] for v in mine] == [view["id"]]
    assert (
        await appr.delete(f"/api/views/{view['id']}", headers=bearer(appr_s))
    ).status_code == 404
    bad = await ac.post(
        "/api/views", json={"name": "x", "filters": {"nope": 1}}, headers=bearer(admin)
    )
    assert bad.status_code == 422
    assert (
        await ac.post("/api/views", json={"name": "  ", "filters": {}}, headers=bearer(admin))
    ).status_code == 422
    assert (await ac.delete(f"/api/views/{view['id']}", headers=bearer(admin))).status_code == 200
    assert (await ac.get("/api/views", headers=bearer(admin))).json()["data"] == []
    other = await make_client()
    o = await signup(other, "z@other.com", "Z Co")
    assert (await other.get("/api/views", headers=bearer(o))).json()["data"] == []


async def test_view_limit(client: AsyncClient) -> None:
    s = await signup(client)
    for i in range(20):
        assert (
            await client.post(
                "/api/views", json={"name": f"v{i}", "filters": {}}, headers=bearer(s)
            )
        ).status_code == 201
    assert (
        await client.post("/api/views", json={"name": "extra", "filters": {}}, headers=bearer(s))
    ).status_code == 409
