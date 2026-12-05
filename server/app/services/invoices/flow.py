"""The invoice workflow state machine: the single place that says which status can follow which,
and the only place a human-driven status change is recorded (history + audit)."""

import uuid
from decimal import Decimal

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.models import Invoice, InvoiceEvent, InvoiceStatus, User
from app.services import audit

S = InvoiceStatus

TRANSITIONS: dict[InvoiceStatus, frozenset[InvoiceStatus]] = {
    S.EXTRACTING: frozenset({S.NEEDS_REVIEW, S.READY_FOR_APPROVAL, S.FAILED}),
    S.FAILED: frozenset({S.EXTRACTING, S.NEEDS_REVIEW, S.READY_FOR_APPROVAL}),
    S.NEEDS_REVIEW: frozenset({S.READY_FOR_APPROVAL, S.EXTRACTING}),
    S.READY_FOR_APPROVAL: frozenset({S.NEEDS_REVIEW, S.PENDING_APPROVAL, S.ON_HOLD, S.EXTRACTING}),
    S.PENDING_APPROVAL: frozenset({S.APPROVED, S.REJECTED, S.ON_HOLD}),
    S.APPROVED: frozenset({S.PAID, S.ON_HOLD}),
    S.REJECTED: frozenset({S.NEEDS_REVIEW}),
    S.ON_HOLD: frozenset({S.READY_FOR_APPROVAL}),
    S.PAID: frozenset(),
}
# Statuses where the fields may be edited. Everything from submission on is frozen.
EDITABLE = frozenset({S.NEEDS_REVIEW, S.READY_FOR_APPROVAL, S.REJECTED, S.FAILED})
LABEL = {s: s.value.replace("_", " ").lower() for s in InvoiceStatus}


def inr(v: Decimal | None) -> str:
    if v is None:
        return "—"
    whole, _, frac = f"{v:.2f}".partition(".")
    sign, whole = ("-", whole[1:]) if whole.startswith("-") else ("", whole)
    head, tail = whole[:-3], whole[-3:]
    groups: list[str] = []
    while len(head) > 2:
        groups.insert(0, head[-2:])
        head = head[:-2]
    if head:
        groups.insert(0, head)
    return f"{sign}₹{','.join([*groups, tail])}.{frac}"


def label(inv: Invoice) -> str:
    return inv.invoice_number or inv.document.original_filename


def check(inv: Invoice, to: InvoiceStatus) -> None:
    if to not in TRANSITIONS[inv.status]:
        raise AppError(
            f"This invoice is {LABEL[inv.status]}, so it can't become {LABEL[to]}.",
            status_code=409,
            code="invalid_transition",
        )


def require_editable(inv: Invoice) -> None:
    if inv.status == S.EXTRACTING:
        raise AppError("Fields are still being extracted.", status_code=409, code="extracting")
    if inv.status not in EDITABLE:
        raise AppError(
            f"This invoice is {LABEL[inv.status]} and can't be edited. Reject or release it first.",
            status_code=409,
            code="locked",
        )


def log_event(
    session: AsyncSession,
    inv: Invoice,
    actor: User,
    action: str,
    to: InvoiceStatus,
    note: str | None = None,
    *,
    extra: dict[str, object] | None = None,
) -> None:
    """Record one workflow step. `to` may equal the current status (a first of two approvals)."""
    frm = inv.status
    if to != frm:
        check(inv, to)
    inv.status = to
    session.add(
        InvoiceEvent(
            id=uuid.uuid4(),
            invoice_id=inv.id,
            action=action,
            from_status=frm.value,
            to_status=to.value,
            actor_id=actor.id,
            note=note,
        )
    )
    after: dict[str, object] = {"status": to.value, **(extra or {})}
    if note:
        after["note"] = note
    audit.record(
        session,
        org_id=inv.organization_id,
        actor=actor,
        action=f"invoice.{action}",
        entity_type="invoice",
        entity_id=inv.id,
        label=label(inv),
        before={"status": frm.value},
        after=after,
    )
