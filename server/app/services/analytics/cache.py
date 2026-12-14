"""A short per-organization cache for dashboard numbers. Any committed change to invoices (or what
hangs off them) clears it, so a number is never staler than the last commit, and the TTL only
bounds memory and covers changes made outside this process."""

import time
import uuid
from typing import Any

from sqlalchemy import event
from sqlalchemy.orm import Session

from app.models import (
    Approval,
    Document,
    FieldCorrection,
    Invoice,
    InvoiceEvent,
    InvoiceLineItem,
    ValidationIssue,
    Vendor,
)

TTL_SECONDS = 30.0
MAX_ENTRIES = 500
_store: dict[tuple[uuid.UUID, str], tuple[float, Any]] = {}
_generation = 0
_ALL = "analytics_all"
_ORGS = "analytics_orgs"
_OWNED = (Invoice, Document, Vendor)  # carry organization_id
_CHILD = (InvoiceLineItem, ValidationIssue, FieldCorrection, InvoiceEvent, Approval)
_TABLES = {m.__tablename__ for m in (*_OWNED, *_CHILD)}


def generation() -> int:
    return _generation


def get(org_id: uuid.UUID, key: str) -> Any | None:
    hit = _store.get((org_id, key))
    if hit is None or hit[0] < time.monotonic():
        _store.pop((org_id, key), None)
        return None
    return hit[1]


def put(org_id: uuid.UUID, key: str, value: Any, gen: int) -> None:
    """Skipped when something was invalidated while the value was being computed."""
    if gen != _generation:
        return
    if len(_store) >= MAX_ENTRIES:
        _store.clear()
    _store[(org_id, key)] = (time.monotonic() + TTL_SECONDS, value)


def invalidate(org_id: uuid.UUID | None = None) -> None:
    global _generation
    _generation += 1
    if org_id is None:
        _store.clear()
    else:
        for k in [k for k in _store if k[0] == org_id]:
            del _store[k]


@event.listens_for(Session, "before_flush")
def _collect(session: Session, *_: object) -> None:
    for obj in (*session.new, *session.dirty, *session.deleted):
        if isinstance(obj, _OWNED):
            session.info.setdefault(_ORGS, set()).add(obj.organization_id)
        elif isinstance(obj, _CHILD):
            session.info[_ALL] = True


@event.listens_for(Session, "do_orm_execute")
def _bulk(state: Any) -> None:
    table = getattr(state.statement, "table", None)
    if (state.is_update or state.is_delete) and getattr(table, "name", None) in _TABLES:
        state.session.info[_ALL] = True


@event.listens_for(Session, "after_commit")
def _clear(session: Session) -> None:
    orgs: set[uuid.UUID] = session.info.pop(_ORGS, set())
    if session.info.pop(_ALL, False):
        invalidate()
    for org in orgs:
        invalidate(org)


@event.listens_for(Session, "after_rollback")
def _forget(session: Session) -> None:
    session.info.pop(_ORGS, None)
    session.info.pop(_ALL, None)
