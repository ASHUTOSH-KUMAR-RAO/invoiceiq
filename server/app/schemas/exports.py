import re
import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

from app.models import InvoiceStatus, SavedView, TallySettings


class InvoiceFilters(BaseModel):
    """The invoice-list filters: what a saved view stores and what an export honours."""

    model_config = ConfigDict(extra="forbid")

    status: InvoiceStatus | None = None
    vendor_id: uuid.UUID | None = None
    date_from: date | None = None
    date_to: date | None = None
    min_amount: Decimal | None = Field(default=None, ge=0, lt=Decimal(10) ** 13)
    max_amount: Decimal | None = Field(default=None, ge=0, lt=Decimal(10) ** 13)
    q: str | None = Field(default=None, max_length=100)
    due: Literal["overdue", "soon"] | None = None
    sort: Literal["created", "due"] | None = None

    def stored(self) -> dict[str, Any]:
        return self.model_dump(mode="json", exclude_none=True)

    def query(self) -> dict[str, Any]:
        """Keyword arguments for `service.filtered` (sort doesn't filter)."""
        return self.model_dump(exclude={"sort"})


Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]


class SavedViewIn(BaseModel):
    name: Name
    filters: InvoiceFilters


class SavedViewOut(BaseModel):
    id: uuid.UUID
    name: str
    filters: dict[str, Any]
    created_at: datetime

    @classmethod
    def of(cls, v: SavedView) -> "SavedViewOut":
        return cls(id=v.id, name=v.name, filters=v.filters, created_at=v.created_at)


_CTRL = re.compile(r"[\x00-\x1f\x7f]")
Ledger = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


class TallySettingsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    company_name: (
        Annotated[str, StringConstraints(strip_whitespace=True, max_length=100)] | None
    ) = None
    voucher_type: Ledger
    purchase_ledger: Ledger
    cgst_ledger: Ledger
    sgst_ledger: Ledger
    igst_ledger: Ledger
    cess_ledger: Ledger
    round_off_ledger: Ledger

    @field_validator("*")
    @classmethod
    def _plain_text(cls, v: str | None) -> str | None:
        if v is not None and _CTRL.search(v):
            raise ValueError("Use plain text without control characters.")
        return v or None


class TallySettingsOut(TallySettingsIn):
    @classmethod
    def of(cls, t: TallySettings | None) -> "TallySettingsOut":
        t = t or default_tally()
        return cls(
            company_name=t.company_name,
            voucher_type=t.voucher_type,
            purchase_ledger=t.purchase_ledger,
            cgst_ledger=t.cgst_ledger,
            sgst_ledger=t.sgst_ledger,
            igst_ledger=t.igst_ledger,
            cess_ledger=t.cess_ledger,
            round_off_ledger=t.round_off_ledger,
        )


def default_tally() -> TallySettings:
    return TallySettings(
        company_name=None,
        voucher_type="Purchase",
        purchase_ledger="Purchase",
        cgst_ledger="Input CGST",
        sgst_ledger="Input SGST",
        igst_ledger="Input IGST",
        cess_ledger="Input Cess",
        round_off_ledger="Round Off",
    )
