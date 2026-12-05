"""Workflow actions: submit, approve (with rules and separation of duties), reject, hold, pay."""

import uuid
from dataclasses import dataclass
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import AuthContext
from app.core.errors import AppError
from app.models import (
    Approval,
    Document,
    Invoice,
    InvoiceEvent,
    InvoiceStatus,
    Membership,
    PaymentMethod,
    Role,
    User,
    Vendor,
)
from app.schemas.workflow import ActionState, ApprovalOut, EventOut, WorkflowOut
from app.services import notifications, tx
from app.services.invoices import flow, rules_config, service
from app.services.invoices.extract import announce
from app.services.invoices.review import today_ist

S = InvoiceStatus
APPROVER_ROLES = (Role.ADMIN, Role.APPROVER)


@dataclass(frozen=True)
class Block:
    code: str
    message: str
    status: int = 403

    def error(self) -> AppError:
        return AppError(self.message, status_code=self.status, code=self.code)


def current_round(inv: Invoice) -> list[Approval]:
    return [a for a in inv.approvals if a.round == inv.approval_round]


def approve_block(inv: Invoice, user_id: uuid.UUID, role: Role) -> Block | None:
    """Why this person may not approve this invoice right now (None: they may)."""
    if role not in APPROVER_ROLES:
        return Block("forbidden", "Only approvers and admins can approve invoices.")
    if user_id == inv.document.uploaded_by:
        return Block(
            "separation_of_duties", "You uploaded this invoice, so someone else has to approve it."
        )
    if user_id == inv.reviewed_by:
        return Block(
            "separation_of_duties", "You reviewed this invoice, so someone else has to approve it."
        )
    given = current_round(inv)
    if any(a.user_id == user_id for a in given):
        return Block("already_approved", "You already approved this invoice.", 409)
    needs_admin = inv.admin_required and not any(a.role == Role.ADMIN for a in given)
    if needs_admin and inv.approvals_required - len(given) <= 1 and role != Role.ADMIN:
        return Block(
            "admin_needed", "The final approval for this amount has to come from an admin."
        )
    return None


def actions_for(inv: Invoice, ctx: AuthContext) -> dict[str, ActionState]:
    st, role = inv.status, ctx.role
    is_approver = role in APPROVER_ROLES

    def state(ok: bool, relevant: bool, reason: str | None = None) -> ActionState:
        return ActionState(
            allowed=relevant and ok and reason is None, reason=reason if relevant else None
        )

    submit_reason = None
    if inv.reviewed_by is None:
        submit_reason = "Mark this invoice as reviewed before submitting it."
    elif inv.total is None:
        submit_reason = "Add a total before submitting."
    block = approve_block(inv, ctx.user.id, role)
    approver_reason = None if is_approver else "Only approvers and admins can do this."
    return {
        "submit": state(True, st == S.READY_FOR_APPROVAL, submit_reason),
        "approve": state(True, st == S.PENDING_APPROVAL, block.message if block else None),
        "reject": state(True, st == S.PENDING_APPROVAL, approver_reason),
        "hold": state(
            True, st in (S.READY_FOR_APPROVAL, S.PENDING_APPROVAL, S.APPROVED), approver_reason
        ),
        "release": state(True, st == S.ON_HOLD, approver_reason),
        "pay": state(
            True,
            st == S.APPROVED,
            None if role == Role.ADMIN else "Only admins can mark an invoice as paid.",
        ),
        "reopen": state(True, st == S.REJECTED),
    }


async def _lock(session: AsyncSession, org_id: uuid.UUID, inv_id: uuid.UUID) -> Invoice:
    inv = await service.get_invoice(session, org_id, inv_id)
    # Lock the bare row first (a locking read can't join), then reload so decisions use fresh data.
    await session.execute(select(Invoice.id).where(Invoice.id == inv.id).with_for_update())
    await session.refresh(inv)
    return inv


async def _people(
    session: AsyncSession, org_id: uuid.UUID, ids: list[uuid.UUID | None]
) -> list[User]:
    wanted = [i for i in ids if i is not None]
    if not wanted:
        return []
    rows = await session.scalars(
        select(User)
        .join(Membership, Membership.user_id == User.id)
        .where(Membership.organization_id == org_id, User.id.in_(wanted))
    )
    return list(rows)


def _stakeholders(inv: Invoice) -> list[uuid.UUID | None]:
    return [inv.document.uploaded_by, inv.reviewed_by, inv.submitted_by]


async def _finish(session: AsyncSession, inv: Invoice) -> Invoice:
    await tx.commit(session)
    await announce(session, inv)
    return inv


# ───────────────────────── actions ─────────────────────────
async def submit(
    session: AsyncSession, ctx: AuthContext, inv_id: uuid.UUID, note: str | None
) -> Invoice:
    inv = await _lock(session, ctx.org.id, inv_id)
    flow.check(inv, S.PENDING_APPROVAL)
    if inv.reviewed_by is None:
        raise AppError(
            "Mark this invoice as reviewed before submitting it.",
            status_code=409,
            code="not_reviewed",
        )
    if inv.total is None:
        raise AppError("Add a total before submitting.", status_code=409, code="no_total")
    tiers, _ = await rules_config.load(session, ctx.org.id)
    tier = rules_config.pick(tiers, inv.total)
    inv.approval_round += 1
    inv.approvals_required, inv.admin_required = tier.approvals, tier.require_admin
    inv.submitted_by = ctx.user.id
    flow.log_event(
        session,
        inv,
        ctx.user,
        "submit",
        S.PENDING_APPROVAL,
        note,
        extra={"approvals_required": tier.approvals, "admin_required": tier.require_admin},
    )
    members = await session.scalars(
        select(User)
        .join(Membership, Membership.user_id == User.id)
        .where(Membership.organization_id == ctx.org.id, Membership.role.in_(APPROVER_ROLES))
    )
    eligible = [u for u in members if u.id not in (inv.document.uploaded_by, inv.reviewed_by)]
    notifications.notify(
        session,
        org_id=ctx.org.id,
        recipients=eligible,
        actor=ctx.user,
        kind="ASSIGNED",
        title=f"{flow.label(inv)} needs your approval",
        body=(
            f"{inv.vendor_name or 'Unknown vendor'} · {flow.inr(inv.total)}"
            f" · submitted by {ctx.user.name}"
        ),
        invoice_id=inv.id,
    )
    return await _finish(session, inv)


async def approve(
    session: AsyncSession, ctx: AuthContext, inv_id: uuid.UUID, note: str | None
) -> Invoice:
    inv = await _lock(session, ctx.org.id, inv_id)
    if inv.status != S.PENDING_APPROVAL:
        raise AppError(
            f"This invoice is {flow.LABEL[inv.status]}, so it can't be approved.",
            status_code=409,
            code="invalid_transition",
        )
    if block := approve_block(inv, ctx.user.id, ctx.role):
        raise block.error()
    inv.approvals.append(
        Approval(user_id=ctx.user.id, round=inv.approval_round, role=ctx.role.value, note=note)
    )
    given = current_round(inv)
    done = len(given) >= inv.approvals_required and (
        not inv.admin_required or any(a.role == Role.ADMIN for a in given)
    )
    if done:
        flow.log_event(session, inv, ctx.user, "approve", S.APPROVED, note)
        notifications.notify(
            session,
            org_id=ctx.org.id,
            recipients=await _people(session, ctx.org.id, _stakeholders(inv)),
            actor=ctx.user,
            kind="APPROVED",
            title=f"{flow.label(inv)} was approved",
            body=f"{flow.inr(inv.total)} · approved by {ctx.user.name}",
            invoice_id=inv.id,
        )
    else:
        flow.log_event(
            session,
            inv,
            ctx.user,
            "approve",
            S.PENDING_APPROVAL,
            note,
            extra={"approvals": f"{len(given)} of {inv.approvals_required}"},
        )
    return await _finish(session, inv)


async def reject(
    session: AsyncSession, ctx: AuthContext, inv_id: uuid.UUID, reason: str
) -> Invoice:
    _need_role(ctx)
    inv = await _lock(session, ctx.org.id, inv_id)
    flow.log_event(session, inv, ctx.user, "reject", S.REJECTED, reason)
    notifications.notify(
        session,
        org_id=ctx.org.id,
        recipients=await _people(session, ctx.org.id, _stakeholders(inv)),
        actor=ctx.user,
        kind="REJECTED",
        title=f"{flow.label(inv)} was rejected",
        body=f"{ctx.user.name}: {reason}",
        invoice_id=inv.id,
    )
    return await _finish(session, inv)


async def hold(session: AsyncSession, ctx: AuthContext, inv_id: uuid.UUID, reason: str) -> Invoice:
    _need_role(ctx)
    inv = await _lock(session, ctx.org.id, inv_id)
    flow.log_event(session, inv, ctx.user, "hold", S.ON_HOLD, reason)
    return await _finish(session, inv)


async def release(
    session: AsyncSession, ctx: AuthContext, inv_id: uuid.UUID, note: str | None
) -> Invoice:
    _need_role(ctx)
    inv = await _lock(session, ctx.org.id, inv_id)
    flow.log_event(session, inv, ctx.user, "release", S.READY_FOR_APPROVAL, note)
    return await _finish(session, inv)


async def reopen(
    session: AsyncSession, ctx: AuthContext, inv_id: uuid.UUID, note: str | None
) -> Invoice:
    inv = await _lock(session, ctx.org.id, inv_id)
    inv.reviewed_by = inv.reviewed_at = None
    flow.log_event(session, inv, ctx.user, "reopen", S.NEEDS_REVIEW, note)
    return await _finish(session, inv)


async def pay(
    session: AsyncSession,
    ctx: AuthContext,
    inv_id: uuid.UUID,
    on: date,
    method: PaymentMethod,
    reference: str,
) -> Invoice:
    if ctx.role != Role.ADMIN:
        raise AppError(
            "Only admins can mark an invoice as paid.", status_code=403, code="forbidden"
        )
    inv = await _lock(session, ctx.org.id, inv_id)
    flow.check(inv, S.PAID)
    if on > today_ist():
        raise AppError(
            "The payment date can't be in the future.", status_code=422, code="bad_payment_date"
        )
    inv.paid_on, inv.payment_method, inv.payment_reference, inv.paid_by = (
        on,
        method,
        reference,
        ctx.user.id,
    )
    flow.log_event(
        session,
        inv,
        ctx.user,
        "pay",
        S.PAID,
        None,
        extra={"paid_on": on.isoformat(), "method": method.value, "reference": reference},
    )
    notifications.notify(
        session,
        org_id=ctx.org.id,
        recipients=await _people(session, ctx.org.id, _stakeholders(inv)),
        actor=ctx.user,
        kind="PAID",
        title=f"{flow.label(inv)} was paid",
        body=f"{flow.inr(inv.total)} via {method.value}, ref {reference}",
        invoice_id=inv.id,
    )
    return await _finish(session, inv)


def _need_role(ctx: AuthContext) -> None:
    if ctx.role not in APPROVER_ROLES:
        raise AppError("Only approvers and admins can do this.", status_code=403, code="forbidden")


async def bulk_approve(
    session: AsyncSession, ctx: AuthContext, ids: list[uuid.UUID], note: str | None
) -> list[dict[str, object]]:
    """Each invoice is checked against the rules on its own; one failure never blocks the rest."""
    results: list[dict[str, object]] = []
    for inv_id in dict.fromkeys(ids):
        try:
            inv = await approve(session, ctx, inv_id, note)
            results.append(
                {"id": str(inv_id), "ok": True, "status": inv.status.value, "error": None}
            )
        except AppError as exc:
            await tx.rollback(session)
            await session.refresh(ctx.user)  # a rollback expires every loaded row, ctx included
            await session.refresh(ctx.org)
            results.append(
                {
                    "id": str(inv_id),
                    "ok": False,
                    "status": None,
                    "error": exc.message,
                    "code": exc.code,
                }
            )
    return results


# ───────────────────────── read side ─────────────────────────
async def workflow_out(
    session: AsyncSession, ctx: AuthContext, inv: Invoice, suggested: date | None
) -> WorkflowOut:
    events = list(
        await session.scalars(
            select(InvoiceEvent)
            .where(InvoiceEvent.invoice_id == inv.id)
            .order_by(InvoiceEvent.created_at, InvoiceEvent.id)
        )
    )
    ids = [e.actor_id for e in events] + [a.user_id for a in inv.approvals]
    names = {u.id: u.name for u in await _people(session, ctx.org.id, ids)}
    return WorkflowOut(
        approvals_required=inv.approvals_required,
        admin_required=inv.admin_required,
        approvals=[
            ApprovalOut(
                user_id=a.user_id,
                name=names.get(a.user_id, "Former member") if a.user_id else "Former member",
                role=a.role,
                note=a.note,
                created_at=a.created_at,
            )
            for a in current_round(inv)
        ],
        actions=actions_for(inv, ctx),
        timeline=[
            EventOut(
                id=e.id,
                action=e.action,
                from_status=e.from_status,
                to_status=e.to_status,
                actor_id=e.actor_id,
                actor_name=names.get(e.actor_id, "Former member") if e.actor_id else "System",
                note=e.note,
                created_at=e.created_at,
            )
            for e in events
        ],
        suggested_due_date=suggested,
        paid_on=inv.paid_on,
        payment_method=inv.payment_method,
        payment_reference=inv.payment_reference,
    )


async def inbox(session: AsyncSession, ctx: AuthContext, limit: int = 100) -> list[Invoice]:
    """Pending invoices this person is allowed to approve, soonest due first."""
    if ctx.role not in APPROVER_ROLES:
        return []
    rows = (
        (
            await session.execute(
                select(Invoice)
                .join(Document, Document.id == Invoice.id)
                .where(
                    Invoice.organization_id == ctx.org.id,
                    Invoice.status == S.PENDING_APPROVAL,
                    Document.deleted_at.is_(None),
                )
                .order_by(Invoice.due_date.asc().nulls_last(), Invoice.created_at, Invoice.id)
                .limit(500)
            )
        )
        .scalars()
        .unique()
    )
    out = [i for i in rows if approve_block(i, ctx.user.id, ctx.role) is None]
    return out[:limit]


async def full_detail(session: AsyncSession, ctx: AuthContext, inv: Invoice) -> dict[str, object]:
    """The invoice with its workflow state for the person asking (their allowed actions)."""
    out = await service.detail(session, inv)
    suggested = None
    if inv.due_date is None and inv.invoice_date is not None and inv.vendor_id is not None:
        vendor = await session.get(Vendor, inv.vendor_id)
        if vendor is not None and vendor.payment_terms_days is not None:
            suggested = inv.invoice_date + timedelta(days=vendor.payment_terms_days)
    out.workflow = await workflow_out(session, ctx, inv, suggested)
    return out.model_dump(mode="json")
