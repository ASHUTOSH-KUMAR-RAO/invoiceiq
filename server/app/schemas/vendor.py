import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Any

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator


class VendorOut(BaseModel):
    id: uuid.UUID
    name: str
    gstin: str | None
    address: str | None
    contact_email: str | None
    payment_terms_days: int | None
    invoice_count: int
    total_spend: Decimal
    last_invoice_date: date | None
    created_at: datetime


class VendorPatch(BaseModel):
    """Only the fields present are changed; null clears an optional field."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    name: Annotated[str, Field(min_length=1, max_length=200)] | None = None
    address: Annotated[str | None, Field(max_length=500)] = None
    contact_email: EmailStr | None = None
    payment_terms_days: Annotated[int | None, Field(ge=0, le=365)] = None

    @field_validator("*", mode="before")
    @classmethod
    def _blank(cls, v: Any) -> Any:
        return None if isinstance(v, str) and not v.strip() else v


class MergeIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    into: uuid.UUID
