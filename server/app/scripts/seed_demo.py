"""Demo workspace: one organization, a user per role, vendors and six months of realistic invoices
in every status, so the dashboard and reports look full.

    npm run seed:demo            # refuses when ENVIRONMENT=production
    npm run seed:demo -- --force # only if you really mean it

Re-running replaces the demo workspace (and only it). Invoices have no stored PDF, so the review
screen shows their fields but no page image."""

import asyncio
import random
import sys
import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.demo import DEMO_ADMIN_EMAIL, DEMO_ORG_SLUG
from app.core.security import hash_password
from app.db.session import _sessionmaker, dispose_engine
from app.models import (
    Approval,
    Document,
    DocumentStatus,
    ExtractionSource,
    FieldCorrection,
    Invoice,
    InvoiceEvent,
    InvoiceLineItem,
    InvoiceStatus,
    Membership,
    Organization,
    PaymentMethod,
    Role,
    Severity,
    User,
    ValidationIssue,
    Vendor,
)
from app.services.invoices.gst import checksum_char
from app.services.invoices.review import today_ist

S = InvoiceStatus
ORG_SLUG = DEMO_ORG_SLUG
PASSWORD = "DemoPass#2026"
PEOPLE = [
    ("Meera Iyer", DEMO_ADMIN_EMAIL, Role.ADMIN),
    ("Arjun Mehta", "demo-approver@invoiceiq.demo", Role.APPROVER),
    ("Kavya Nair", "demo-uploader@invoiceiq.demo", Role.UPLOADER),
]
BUYER_GSTIN = "29AABCD1234E1Z" + checksum_char("29AABCD1234E1Z")
CENT = Decimal("0.01")
# (name, state code, PAN-like body, payment terms)
VENDORS = [
    ("Sharma Hardware & Tools", "29", "ABCPS1234F", 30),
    ("Bharat Office Supplies", "27", "AAACB5678K", 30),
    ("Sunrise Logistics Pvt Ltd", "29", "AAECS4321M", 15),
    ("Kaveri Packaging Co", "33", "AABFK9876P", 45),
    ("Delta IT Services LLP", "29", "AAJFD2468R", 30),
    ("Himalaya Stationers", "07", "ABGPH1357L", 15),
    ("Patel Electricals", "24", "AAHFP8642B", 30),
    ("GreenLeaf Facility Mgmt", "29", "AAKCG7531D", 30),
    ("Orion Cloud Hosting", "27", "AAICO1593Q", 15),
    ("Mehta Printers", "27", "ABLPM3579N", 45),
    ("Southern Cargo Movers", "33", "AAHCS9513T", 30),
    ("Quick Print Works", "29", "AAXFQ2846H", 30),  # GSTIN deliberately invalid (see below)
]
HSN = ["8467", "4820", "9965", "3923", "9983", "4817", "8536", "9987", "9984", "4911"]
FIELDS = [
    "total",
    "invoice_date",
    "vendor_gstin",
    "invoice_number",
    "vendor_name",
    "due_date",
    "subtotal",
    "cgst",
]


def gstin(state: str, pan: str, bad: bool = False) -> str:
    body = f"{state}{pan}1Z"
    good = checksum_char(body)
    return body + ("A" if good != "A" else "B") if bad else body + good


def q(v: Decimal) -> Decimal:
    return v.quantize(CENT, ROUND_HALF_UP)


def at(d: date, hour: int) -> datetime:
    return datetime(d.year, d.month, d.day, hour, tzinfo=UTC)


def pick_status(rng: random.Random, age: int) -> InvoiceStatus:
    table = (
        [(S.PAID, 90), (S.REJECTED, 5), (S.ON_HOLD, 5)]
        if age > 75
        else [
            (S.PAID, 70),
            (S.APPROVED, 15),
            (S.REJECTED, 5),
            (S.ON_HOLD, 5),
            (S.PENDING_APPROVAL, 5),
        ]
        if age > 30
        else [
            (S.PAID, 25),
            (S.APPROVED, 22),
            (S.PENDING_APPROVAL, 20),
            (S.READY_FOR_APPROVAL, 10),
            (S.NEEDS_REVIEW, 12),
            (S.REJECTED, 6),
            (S.ON_HOLD, 5),
        ]
    )
    return rng.choices([s for s, _ in table], [w for _, w in table])[0]


async def reset(s: AsyncSession) -> None:
    org = await s.scalar(select(Organization).where(Organization.slug == ORG_SLUG))
    if org:
        await s.delete(org)  # cascades to everything in the workspace
    await s.execute(delete(User).where(User.email.in_([e for _, e, _ in PEOPLE])))
    await s.flush()


async def seed() -> dict[str, int]:
    rng = random.Random(2026)
    today = today_ist()
    now = datetime.now(UTC)
    async with _sessionmaker()() as s:
        await reset(s)
        pw = await hash_password(PASSWORD)
        org = Organization(name="Demo Traders Pvt Ltd", slug=ORG_SLUG)
        users = {r: User(name=n, email=e, password_hash=pw) for n, e, r in PEOPLE}
        s.add(org)
        s.add_all(users.values())
        await s.flush()
        s.add_all(
            Membership(user_id=u.id, organization_id=org.id, role=r) for r, u in users.items()
        )
        admin, approver, uploader = users[Role.ADMIN], users[Role.APPROVER], users[Role.UPLOADER]

        vendors = [
            Vendor(
                organization_id=org.id,
                name=n,
                gstin=gstin(st, pan, bad=n == "Quick Print Works"),
                payment_terms_days=terms,
            )
            for n, st, pan, terms in VENDORS
        ]
        s.add_all(vendors)
        await s.flush()

        counts = {"invoices": 0}
        seq: dict[uuid.UUID, int] = {}
        made: list[tuple[Invoice, Vendor]] = []
        first_day = (today.replace(day=1) - timedelta(days=150)).replace(day=1)
        span = (today - first_day).days
        for _ in range(135):
            v = rng.choices(vendors, [9, 8, 7, 6, 6, 5, 5, 4, 4, 3, 3, 2])[0]
            day = first_day + timedelta(days=rng.randint(0, span))
            age = (today - day).days
            status = pick_status(rng, age)
            seq[v.id] = seq.get(v.id, 0) + 1
            number = f"{''.join(w[0] for w in v.name.split()[:3]).upper()}/{day.year % 100}-{(day.year + 1) % 100}/{seq[v.id]:04d}"
            sub = q(
                Decimal(str(round(rng.lognormvariate(10.4, 0.9) / 10) * 10))
                .max(Decimal(1500))
                .min(Decimal(900000))
            )
            rate = Decimal(rng.choices([5, 12, 18, 28], [10, 15, 65, 10])[0])
            intra = v.gstin is not None and v.gstin[:2] == "29"
            half = q(sub * rate / 200)
            cgst, sgst, igst = (half, half, None) if intra else (None, None, q(sub * rate / 100))
            tax = (half * 2) if intra else (igst or Decimal(0))
            total = sub + tax
            round_off = None
            if rng.random() < 0.25 and total != total.to_integral_value():
                rounded = total.to_integral_value(ROUND_HALF_UP)
                round_off, total = q(rounded - total), q(rounded)
            doc_id = uuid.uuid4()
            created = at(day, rng.randint(8, 18))
            s.add(
                Document(
                    id=doc_id,
                    organization_id=org.id,
                    uploaded_by=uploader.id,
                    original_filename=f"{number.replace('/', '-')}.pdf",
                    content_type="application/pdf",
                    size_bytes=rng.randint(60_000, 400_000),
                    sha256=uuid.uuid4().hex * 2,
                    page_count=1,
                    storage_key=f"demo/{doc_id}.pdf",
                    status=DocumentStatus.OCR_DONE,
                    created_at=created,
                )
            )
            await s.flush()
            source = rng.choices([ExtractionSource.AI, ExtractionSource.RULES], [80, 20])[0]
            inv = Invoice(
                id=doc_id,
                organization_id=org.id,
                vendor_id=v.id,
                vendor_name=v.name,
                vendor_gstin=v.gstin,
                buyer_name="Demo Traders Pvt Ltd",
                buyer_gstin=BUYER_GSTIN,
                invoice_number=number,
                invoice_date=day,
                due_date=day + timedelta(days=v.payment_terms_days or 30),
                place_of_supply="Karnataka" if intra else "Other state",
                subtotal=sub,
                cgst=cgst,
                sgst=sgst,
                igst=igst,
                round_off=round_off,
                total=total,
                status=status,
                extraction_source=source,
                fallback_reason=rng.choice(["no_api_key", "timeout"])
                if source == ExtractionSource.RULES and rng.random() < 0.5
                else None,
                created_at=created,
                updated_at=created,
                field_meta={},
                ai_snapshot={"total": str(total)},
            )
            s.add(inv)
            await s.flush()
            # line items that add up to the subtotal exactly
            n = rng.randint(1, 4)
            cuts = sorted(q(sub * Decimal(rng.random())) for _ in range(n - 1))
            parts = [b - a for a, b in zip([Decimal(0), *cuts], [*cuts, sub], strict=True)]
            for i, amount in enumerate(parts, 1):
                qty = Decimal(rng.randint(1, 40))
                s.add(
                    InvoiceLineItem(
                        invoice_id=inv.id,
                        position=i,
                        description=f"{v.name.split()[0]} item {i}",
                        hsn_sac=rng.choice(HSN),
                        quantity=qty,
                        unit="NOS",
                        unit_price=(amount / qty).quantize(Decimal("0.0001")),
                        tax_rate=rate,
                        amount=amount,
                    )
                )

            # history: submit -> approve(s) -> pay / reject / hold
            def ev(
                action: str, frm: S, to: S, when: datetime, who: User, note: str | None = None
            ) -> None:
                s.add(
                    InvoiceEvent(
                        invoice_id=inv.id,
                        action=action,
                        from_status=frm.value,
                        to_status=to.value,
                        actor_id=who.id,
                        note=note,
                        created_at=min(when, now),
                    )
                )

            submit_at = created + timedelta(hours=rng.randint(2, 30))
            if status not in (S.NEEDS_REVIEW, S.READY_FOR_APPROVAL):
                inv.reviewed_by, inv.reviewed_at = approver.id, created + timedelta(hours=1)
                inv.submitted_by, inv.approval_round = uploader.id, 1
                inv.approvals_required = 2 if total > 50000 else 1
                inv.admin_required = total > 50000
                ev("submit", S.READY_FOR_APPROVAL, S.PENDING_APPROVAL, submit_at, uploader)
            if status in (S.APPROVED, S.PAID):
                approve_at = submit_at + timedelta(hours=rng.randint(3, 90))
                s.add(
                    Approval(
                        invoice_id=inv.id,
                        user_id=approver.id,
                        round=1,
                        role="APPROVER",
                        created_at=min(approve_at, now),
                    )
                )
                if inv.approvals_required == 2:
                    s.add(
                        Approval(
                            invoice_id=inv.id,
                            user_id=admin.id,
                            round=1,
                            role="ADMIN",
                            created_at=min(approve_at + timedelta(hours=5), now),
                        )
                    )
                    approve_at += timedelta(hours=5)
                ev(
                    "approve",
                    S.PENDING_APPROVAL,
                    S.APPROVED,
                    approve_at,
                    admin if inv.approvals_required == 2 else approver,
                )
                if status == S.PAID:
                    paid_on = min(approve_at.date() + timedelta(days=rng.randint(1, 12)), today)
                    inv.paid_on, inv.paid_by = paid_on, admin.id
                    inv.payment_method = rng.choice(list(PaymentMethod))
                    inv.payment_reference = f"UTR{rng.randint(10**9, 10**10 - 1)}"
                    ev("pay", S.APPROVED, S.PAID, at(paid_on, 11), admin, None)
            elif status == S.REJECTED:
                ev(
                    "reject",
                    S.PENDING_APPROVAL,
                    S.REJECTED,
                    submit_at + timedelta(hours=20),
                    approver,
                    "Amount does not match the PO",
                )
            elif status == S.ON_HOLD:
                ev(
                    "hold",
                    S.PENDING_APPROVAL,
                    S.ON_HOLD,
                    submit_at + timedelta(hours=20),
                    approver,
                    "Waiting for the vendor's credit note",
                )
            # AI quality: some fields get corrected
            if rng.random() < 0.35:
                for f in rng.sample(FIELDS, rng.randint(1, 3)):
                    s.add(
                        FieldCorrection(
                            invoice_id=inv.id,
                            field=f,
                            ai_value="?",
                            corrected_value="!",
                            corrected_by=approver.id,
                            corrected_at=min(created + timedelta(hours=1), now),
                        )
                    )

            # validation findings
            def issue(
                code: str, sev: Severity, msg: str, resolved: bool, related: uuid.UUID | None = None
            ) -> None:
                s.add(
                    ValidationIssue(
                        invoice_id=inv.id,
                        code=code,
                        severity=sev,
                        message=msg,
                        resolved=resolved,
                        related_invoice_id=related,
                        created_at=min(created, now),
                    )
                )

            if v.name == "Quick Print Works":
                issue(
                    "GSTIN_CHECKSUM",
                    Severity.ERROR,
                    "The vendor GSTIN checksum is wrong.",
                    status not in (S.NEEDS_REVIEW,),
                )
            if status == S.NEEDS_REVIEW:
                issue(
                    "TOTAL_MISMATCH",
                    Severity.ERROR,
                    "Subtotal + taxes does not equal the total.",
                    False,
                )
            elif rng.random() < 0.12:
                issue(
                    rng.choice(["LOW_CONFIDENCE", "TAX_RATE_SLAB", "MISSING_GSTIN"]),
                    Severity.WARNING,
                    "Please double-check this field.",
                    True,
                )
            made.append((inv, v))
            counts["invoices"] += 1

        # The GST report shows its "excluded" list in every recent month: make sure each of the last
        # three months has a paid invoice from the vendor whose GSTIN is invalid.
        bad = next(v for v in vendors if v.name == "Quick Print Works")
        for back in (1, 2, 3):
            y, m = today.year, today.month - back
            if m < 1:
                y, m = y - 1, m + 12
            month = [
                x
                for x in made
                if x[0].status == S.PAID
                and x[0].invoice_date
                and (x[0].invoice_date.year, x[0].invoice_date.month) == (y, m)
            ]
            if month and not any(x[1] is bad for x in month):
                inv, _ = month[0]
                inv.vendor_id, inv.vendor_name, inv.vendor_gstin = bad.id, bad.name, bad.gstin
                s.add(
                    ValidationIssue(
                        invoice_id=inv.id,
                        code="GSTIN_CHECKSUM",
                        severity=Severity.ERROR,
                        message="The vendor GSTIN checksum is wrong.",
                        resolved=True,
                    )
                )

        # duplicates the system caught: re-uploads of existing invoices, rejected
        for orig, v in rng.sample([m for m in made if m[0].status == S.PAID], 5):
            did = uuid.uuid4()
            created = at(
                min(today, (orig.invoice_date or today) + timedelta(days=rng.randint(3, 20))), 10
            )
            s.add(
                Document(
                    id=did,
                    organization_id=org.id,
                    uploaded_by=uploader.id,
                    original_filename=f"{orig.invoice_number}-again.pdf".replace("/", "-"),
                    content_type="application/pdf",
                    size_bytes=90_000,
                    sha256=uuid.uuid4().hex * 2,
                    page_count=1,
                    storage_key=f"demo/{did}.pdf",
                    status=DocumentStatus.OCR_DONE,
                    created_at=created,
                )
            )
            await s.flush()
            dup = Invoice(
                id=did,
                organization_id=org.id,
                vendor_id=v.id,
                vendor_name=v.name,
                vendor_gstin=v.gstin,
                invoice_number=orig.invoice_number,
                invoice_date=orig.invoice_date,
                due_date=orig.due_date,
                subtotal=orig.subtotal,
                cgst=orig.cgst,
                sgst=orig.sgst,
                igst=orig.igst,
                total=orig.total,
                status=S.REJECTED,
                extraction_source=ExtractionSource.AI,
                created_at=created,
                updated_at=created,
                field_meta={},
                ai_snapshot={},
            )
            s.add(dup)
            await s.flush()
            s.add(
                ValidationIssue(
                    invoice_id=did,
                    code="DUPLICATE_INVOICE",
                    severity=Severity.WARNING,
                    message="Same vendor and invoice number as an earlier invoice.",
                    related_invoice_id=orig.id,
                    resolved=False,
                )
            )
            s.add(
                InvoiceEvent(
                    invoice_id=did,
                    action="reject",
                    from_status="PENDING_APPROVAL",
                    to_status="REJECTED",
                    actor_id=approver.id,
                    note="Duplicate of an earlier invoice",
                    created_at=min(created + timedelta(hours=4), now),
                )
            )
            counts["invoices"] += 1
        await s.commit()
        return counts


def main() -> None:
    if get_settings().environment == "production" and "--force" not in sys.argv[1:]:
        sys.exit(
            "Refusing to seed demo data when ENVIRONMENT=production. Pass --force if you really mean it."
        )

    async def run() -> None:
        try:
            counts = await seed()
        finally:
            await dispose_engine()
        print(f"Demo workspace ready: {counts['invoices']} invoices.")  # noqa: T201
        print("Sign in at http://localhost:5173/login with any of:")  # noqa: T201
        for name, email, role in PEOPLE:
            print(f"  {role.value:<9} {email}   (password: {PASSWORD})   {name}")  # noqa: T201

    asyncio.run(run())


if __name__ == "__main__":
    main()
