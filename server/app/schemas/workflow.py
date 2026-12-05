import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Self

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.models import PaymentMethod

Note = Annotated[str, Field(min_length=1, max_length=500)]
Reason = Annotated[str, Field(min_length=3, max_length=500)]


class NoteIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    note: Annotated[str | None, Field(max_length=500)] = None


class ReasonIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    reason: Reason


class PayIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    payment_date: date
    method: PaymentMethod
    reference: Annotated[str, Field(min_length=1, max_length=60)]


class BulkApproveIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    ids: Annotated[list[uuid.UUID], Field(min_length=1, max_length=50)]
    note: Annotated[str | None, Field(max_length=500)] = None


class TierIO(BaseModel):
    model_config = ConfigDict(extra="forbid")

    max_amount: Annotated[Decimal | None, Field(gt=0, lt=Decimal(10) ** 13, decimal_places=2)] = (
        None
    )
    approvals: Annotated[int, Field(ge=1, le=5)]
    require_admin: bool = False


class RulesIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    tiers: Annotated[list[TierIO], Field(min_length=1, max_length=6)]

    @model_validator(mode="after")
    def _shape(self) -> Self:
        caps = [t.max_amount for t in self.tiers]
        if caps[-1] is not None:
            raise ValueError("The last tier must have no upper limit.")
        bounded = [c for c in caps[:-1] if c is not None]
        if len(bounded) != len(caps) - 1:
            raise ValueError("Only the last tier can have no upper limit.")
        if any(a >= b for a, b in zip(bounded, bounded[1:], strict=False)):
            raise ValueError("Amount limits must increase from one tier to the next.")
        return self


class ActionState(BaseModel):
    allowed: bool
    reason: str | None = None


class EventOut(BaseModel):
    id: uuid.UUID
    action: str
    from_status: str
    to_status: str
    actor_id: uuid.UUID | None
    actor_name: str
    note: str | None
    created_at: datetime


class ApprovalOut(BaseModel):
    user_id: uuid.UUID | None
    name: str
    role: str
    note: str | None
    created_at: datetime


class WorkflowOut(BaseModel):
    approvals_required: int
    admin_required: bool
    approvals: list[ApprovalOut]
    actions: dict[str, ActionState]
    timeline: list[EventOut]
    suggested_due_date: date | None
    paid_on: date | None
    payment_method: PaymentMethod | None
    payment_reference: str | None
