import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Any

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.config import get_settings
from app.models import ExtractionSource, Invoice, InvoiceStatus, Severity
from app.schemas.document import DocumentOut
from app.schemas.workflow import WorkflowOut
from app.services.invoices.gst import normalize
from app.services.invoices.review import today_ist

LIMIT = Decimal(10) ** 13
Amount = Annotated[Decimal, Field(gt=-LIMIT, lt=LIMIT, decimal_places=4)]


_NO_DUE = frozenset(
    {InvoiceStatus.PAID, InvoiceStatus.REJECTED, InvoiceStatus.FAILED, InvoiceStatus.EXTRACTING}
)


class InvoiceOut(BaseModel):
    """What the list, the live stream and the dashboard need."""

    id: uuid.UUID
    status: InvoiceStatus
    stage: str | None
    error_message: str | None
    filename: str
    vendor_id: uuid.UUID | None
    vendor_name: str | None
    vendor_gstin: str | None
    invoice_number: str | None
    invoice_date: date | None
    due_date: date | None
    currency: str
    total: Decimal | None
    extraction_source: ExtractionSource | None
    fallback_reason: str | None
    errors_open: int
    warnings_open: int
    overdue: bool
    due_soon: bool
    days_to_due: int | None
    approvals_required: int
    approvals_given: int
    paid_on: date | None
    has_thumbnail: bool
    created_at: datetime
    updated_at: datetime

    @classmethod
    def of(cls, i: Invoice) -> "InvoiceOut":
        open_ = [x for x in i.issues if not x.resolved]
        unpaid = i.status not in _NO_DUE and i.due_date is not None
        days = (i.due_date - today_ist()).days if unpaid and i.due_date else None
        return cls(
            id=i.id,
            status=i.status,
            stage=i.stage,
            error_message=i.error_message,
            filename=i.document.original_filename,
            vendor_id=i.vendor_id,
            vendor_name=i.vendor_name,
            vendor_gstin=i.vendor_gstin,
            invoice_number=i.invoice_number,
            invoice_date=i.invoice_date,
            due_date=i.due_date,
            currency=i.currency,
            total=i.total,
            extraction_source=i.extraction_source,
            fallback_reason=i.fallback_reason,
            errors_open=sum(x.severity == Severity.ERROR for x in open_),
            warnings_open=sum(x.severity == Severity.WARNING for x in open_),
            overdue=days is not None and days < 0,
            due_soon=days is not None and 0 <= days <= get_settings().due_soon_days,
            days_to_due=days,
            approvals_required=i.approvals_required,
            approvals_given=sum(a.round == i.approval_round for a in i.approvals),
            paid_on=i.paid_on,
            has_thumbnail=i.document.thumbnail_key is not None,
            created_at=i.created_at,
            updated_at=i.updated_at,
        )


class InvoicePageOut(BaseModel):
    items: list[InvoiceOut]
    next_cursor: str | None


class LineOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    position: int
    description: str
    hsn_sac: str | None
    quantity: Decimal | None
    unit: str | None
    unit_price: Decimal | None
    tax_rate: Decimal | None
    amount: Decimal | None


class IssueOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    code: str
    field: str | None
    severity: Severity
    message: str
    related_invoice_id: uuid.UUID | None
    resolved: bool
    resolution_note: str | None


class PageInfo(BaseModel):
    page_number: int
    width: int
    height: int


class InvoiceDetailOut(InvoiceOut):
    vendor_address: str | None
    buyer_name: str | None
    buyer_gstin: str | None
    place_of_supply: str | None
    subtotal: Decimal | None
    cgst: Decimal | None
    sgst: Decimal | None
    igst: Decimal | None
    cess: Decimal | None
    discount: Decimal | None
    round_off: Decimal | None
    model: str | None
    prompt_version: str | None
    reviewed_at: datetime | None
    reviewed_by: uuid.UUID | None
    field_meta: dict[str, Any]
    line_items: list[LineOut]
    issues: list[IssueOut]
    pages: list[PageInfo]
    document: DocumentOut
    workflow: WorkflowOut | None = None


class LineIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    description: Annotated[str, Field(max_length=500)] = ""
    hsn_sac: Annotated[str | None, Field(max_length=10)] = None
    quantity: Amount | None = None
    unit: Annotated[str | None, Field(max_length=20)] = None
    unit_price: Amount | None = None
    tax_rate: Annotated[Decimal | None, Field(ge=0, le=100, decimal_places=2)] = None
    amount: Amount | None = None


class InvoicePatch(BaseModel):
    """Only the fields present in the request are changed; null clears a field."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    vendor_name: Annotated[str | None, Field(max_length=200)] = None
    vendor_gstin: Annotated[str | None, Field(max_length=20)] = None
    vendor_address: Annotated[str | None, Field(max_length=500)] = None
    buyer_name: Annotated[str | None, Field(max_length=200)] = None
    buyer_gstin: Annotated[str | None, Field(max_length=20)] = None
    invoice_number: Annotated[str | None, Field(max_length=60)] = None
    invoice_date: date | None = None
    due_date: date | None = None
    currency: Annotated[str | None, Field(pattern=r"^[A-Za-z]{3}$")] = None
    place_of_supply: Annotated[str | None, Field(max_length=100)] = None
    subtotal: Amount | None = None
    cgst: Amount | None = None
    sgst: Amount | None = None
    igst: Amount | None = None
    cess: Amount | None = None
    discount: Amount | None = None
    round_off: Amount | None = None
    total: Amount | None = None
    line_items: Annotated[list[LineIn], Field(max_length=200)] | None = None

    @field_validator("vendor_gstin", "buyer_gstin")
    @classmethod
    def _gstin(cls, v: str | None) -> str | None:
        return normalize(v)[:15] or None if v else None

    @field_validator("*", mode="before")
    @classmethod
    def _blank(cls, v: Any) -> Any:
        return None if isinstance(v, str) and not v.strip() else v


class ResolveIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    note: Annotated[str, Field(min_length=3, max_length=500)]


class SummaryOut(BaseModel):
    counts: dict[str, int]
