"""A small dataset with hand-computed expected numbers (see test_analytics.py)."""

import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal as D
from typing import Any

from app.db.session import _sessionmaker
from app.models import (
    Document,
    DocumentStatus,
    ExtractionSource,
    FieldCorrection,
    Invoice,
    InvoiceEvent,
    InvoiceLineItem,
    InvoiceStatus,
    Severity,
    ValidationIssue,
    Vendor,
)
from app.services.invoices.gst import checksum_char
from app.services.invoices.review import today_ist

S = InvoiceStatus


def gstin(prefix14: str = "27AAPFU0939F1Z") -> str:
    return prefix14 + checksum_char(prefix14)


GSTIN1, GSTIN2 = gstin("27AAPFU0939F1Z"), gstin("29ABCDE1234F1Z")


async def add_invoice(
    org: uuid.UUID,
    *,
    status: InvoiceStatus,
    day: date | None,
    total: str | None,
    vendor: str = "Vendor 3",
    vendor_id: uuid.UUID | None = None,
    gst: str | None = None,
    sub: str | None = None,
    cgst: str | None = None,
    sgst: str | None = None,
    igst: str | None = None,
    due: date | None = None,
    paid_on: date | None = None,
    source: ExtractionSource | None = None,
    fallback: str | None = None,
    number: str | None = None,
    lines: list[tuple[str, str]] | None = None,  # (amount, tax rate)
    events: list[tuple[str, int]] | None = None,  # (action, hours after t0)
    corrections: list[str] | None = None,
    issues: list[tuple[str, Severity]] | None = None,
) -> uuid.UUID:
    async with _sessionmaker()() as s:
        doc = Document(
            organization_id=org,
            original_filename="inv.pdf",
            content_type="application/pdf",
            size_bytes=1,
            sha256=uuid.uuid4().hex * 2,
            page_count=1,
            storage_key="k",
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
                vendor_gstin=gst,
                invoice_number=number or f"N-{doc.id.hex[:6]}",
                invoice_date=day,
                due_date=due,
                paid_on=paid_on,
                total=D(total) if total else None,
                subtotal=D(sub) if sub else None,
                cgst=D(cgst) if cgst else None,
                sgst=D(sgst) if sgst else None,
                igst=D(igst) if igst else None,
                extraction_source=source,
                fallback_reason=fallback,
            )
        )
        await s.flush()
        for i, (amount, rate) in enumerate(lines or [], 1):
            s.add(
                InvoiceLineItem(
                    invoice_id=doc.id,
                    position=i,
                    description=f"Item {i}",
                    amount=D(amount),
                    tax_rate=D(rate),
                )
            )
        t0 = datetime(2026, 11, 1, 10, 0, tzinfo=UTC)
        for action, hours in events or []:
            s.add(
                InvoiceEvent(
                    invoice_id=doc.id,
                    action=action,
                    from_status="x",
                    to_status="y",
                    created_at=t0 + timedelta(hours=hours),
                )
            )
        for field in corrections or []:
            s.add(
                FieldCorrection(invoice_id=doc.id, field=field, ai_value="a", corrected_value="b")
            )
        for code, sev in issues or []:
            s.add(ValidationIssue(invoice_id=doc.id, code=code, severity=sev, message=code))
        await s.commit()
        return doc.id


async def seed(org: uuid.UUID) -> dict[str, uuid.UUID]:
    """Range 2026-09-01..2026-11-30 holds A..G; H, P and M fall outside it."""
    today = today_ist()
    async with _sessionmaker()() as s:
        v1 = Vendor(organization_id=org, name="Vendor 1", gstin=GSTIN1)
        v2 = Vendor(organization_id=org, name="Vendor 2", gstin=GSTIN2)
        s.add_all([v1, v2])
        await s.commit()
    ids = {
        "A": await add_invoice(  # approved, due in 10 days
            org,
            status=S.APPROVED,
            day=date(2026, 9, 10),
            total="1180.00",
            sub="1000.00",
            cgst="90.00",
            sgst="90.00",
            vendor="Vendor 1",
            vendor_id=v1.id,
            gst=GSTIN1,
            due=today + timedelta(days=10),
            source=ExtractionSource.AI,
            events=[("submit", 0), ("approve", 10)],
            corrections=["total", "vendor_name"],
            issues=[("TOTAL_MISMATCH", Severity.ERROR), ("PAN_DERIVED", Severity.INFO)],
        ),
        "B": await add_invoice(  # paid
            org,
            status=S.PAID,
            day=date(2026, 10, 5),
            total="2360.00",
            sub="2000.00",
            igst="360.00",
            vendor="Vendor 1",
            vendor_id=v1.id,
            gst=GSTIN1,
            due=date(2026, 10, 30),
            paid_on=date(2026, 10, 20),
            source=ExtractionSource.AI,
            events=[("submit", 0), ("approve", 20), ("pay", 50)],
            corrections=["total"],
            lines=[("2000.00", "18.00")],
        ),
        "C": await add_invoice(  # pending, due in 3 days
            org,
            status=S.PENDING_APPROVAL,
            day=date(2026, 10, 15),
            total="500.00",
            vendor="Vendor 2",
            vendor_id=v2.id,
            gst=GSTIN2,
            due=today + timedelta(days=3),
            source=ExtractionSource.RULES,
            issues=[("TOTAL_MISMATCH", Severity.ERROR)],
        ),
        "D": await add_invoice(  # approved and overdue
            org,
            status=S.APPROVED,
            day=date(2026, 11, 2),
            total="1180.00",
            sub="1000.00",
            cgst="90.00",
            sgst="90.00",
            vendor="Vendor 2",
            vendor_id=v2.id,
            gst=GSTIN2,
            due=today - timedelta(days=2),
            source=ExtractionSource.RULES,
            fallback="groq_error",
            events=[("submit", 0), ("approve", 40)],
            lines=[("1000.00", "18.00")],
        ),
        "E": await add_invoice(  # approved, invalid GSTIN, due in 29 days
            org,
            status=S.APPROVED,
            day=date(2026, 11, 10),
            total="118.00",
            sub="100.00",
            cgst="9.00",
            sgst="9.00",
            vendor="Vendor 3",
            gst="27INVALID",
            due=today + timedelta(days=29),
        ),
        "F": await add_invoice(org, status=S.NEEDS_REVIEW, day=date(2026, 11, 20), total="300.00"),
        "G": await add_invoice(  # duplicate, rejected
            org,
            status=S.REJECTED,
            day=date(2026, 11, 21),
            total="700.00",
            issues=[("DUPLICATE_INVOICE", Severity.WARNING)],
        ),
        "H": await add_invoice(org, status=S.APPROVED, day=date(2026, 5, 1), total="9999.00"),
        "P": await add_invoice(  # paid today, dated in the previous period
            org,
            status=S.PAID,
            day=date(2026, 8, 1),
            total="250.00",
            paid_on=today,
        ),
    }
    return ids


def vendor_names(rows: list[dict[str, Any]]) -> list[str]:
    return [r["name"] for r in rows]
