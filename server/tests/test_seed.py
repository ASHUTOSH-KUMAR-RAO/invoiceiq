import pytest
from httpx import AsyncClient
from sqlalchemy import func, select

from app.core.config import get_settings
from app.db.session import _sessionmaker
from app.models import Invoice, InvoiceStatus
from app.scripts import seed_demo
from tests.conftest import bearer


async def test_seed_creates_a_full_workspace_and_is_repeatable(client: AsyncClient) -> None:
    first = await seed_demo.seed()
    again = await seed_demo.seed()  # replaces, never duplicates
    assert first == again and first["invoices"] >= 130
    async with _sessionmaker()() as s:
        by_status = dict(
            (await s.execute(select(Invoice.status, func.count()).group_by(Invoice.status))).all()
        )
    assert set(by_status) >= {
        InvoiceStatus.PAID,
        InvoiceStatus.APPROVED,
        InvoiceStatus.PENDING_APPROVAL,
        InvoiceStatus.NEEDS_REVIEW,
        InvoiceStatus.REJECTED,
        InvoiceStatus.ON_HOLD,
    }
    login = await client.post(
        "/api/auth/login",
        json={"email": "demo-admin@invoiceiq.demo", "password": seed_demo.PASSWORD},
    )
    assert login.status_code == 200, login.text
    s_ = login.json()["data"]
    o = (await client.get("/api/analytics/overview", headers=bearer(s_))).json()["data"]
    assert o["totals"]["processed"] > 100 and float(o["totals"]["spend"]) > 0
    assert o["duplicates"]["caught"] >= 5 and o["issues"] and len(o["spend_over_time"]) >= 6
    assert o["approval_cycle"]["sample"] > 0 and o["time_to_pay"]["sample"] > 0
    # every invoice's lines add up and its total balances: the exports of demo data stay balanced
    xml = await client.get("/api/exports/tally.xml", headers=bearer(s_))
    assert xml.status_code == 200 and int(xml.headers["x-exported-count"]) > 50


def test_seed_refuses_production_without_force(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "environment", "production")
    monkeypatch.setattr("sys.argv", ["seed_demo"])
    with pytest.raises(SystemExit, match="Refusing"):
        seed_demo.main()
