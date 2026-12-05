"""The shape the model must return. Pydantic is the gate: anything else is rejected and retried."""

from collections.abc import Callable
from datetime import date
from decimal import Decimal
from typing import Annotated, Any

from pydantic import AfterValidator, BaseModel, BeforeValidator, ConfigDict, Field, field_validator

from app.services.invoices.parse import parse_amount, parse_date

TEXT_FIELDS = (
    "vendor_name",
    "vendor_gstin",
    "vendor_address",
    "buyer_name",
    "buyer_gstin",
    "invoice_number",
    "place_of_supply",
)
DATE_FIELDS = ("invoice_date", "due_date")
MONEY_FIELDS = ("subtotal", "cgst", "sgst", "igst", "cess", "discount", "round_off", "total")
HEADER_FIELDS = (*TEXT_FIELDS, *DATE_FIELDS, "currency", *MONEY_FIELDS)
MAX_LINES = 200
LIMIT = Decimal(10) ** 13  # fits Numeric(16,2) with room to spare


def _blank_none(v: Any) -> Any:
    return None if isinstance(v, str) and not v.strip() else v


def _money(v: Any) -> Decimal | None:
    v = _blank_none(v)
    if v is None:
        return None
    out = parse_amount(v)
    if out is None or abs(out) >= LIMIT:
        raise ValueError("not an amount")
    return out


def _date(v: Any) -> date | None:
    v = _blank_none(v)
    if v is None or isinstance(v, date):
        return v
    out = parse_date(str(v))
    if out is None:
        raise ValueError("not a date")
    return out


Money = Annotated[Decimal | None, BeforeValidator(_money)]
Date = Annotated[date | None, BeforeValidator(_date)]


def _cap(n: int) -> Callable[[str | None], str | None]:
    """Over-long text is cut, not rejected: one chatty field must not sink the extraction."""
    return lambda v: v[:n] if v else v


T20 = Annotated[str | None, BeforeValidator(_blank_none), AfterValidator(_cap(20))]
T60 = Annotated[str | None, BeforeValidator(_blank_none), AfterValidator(_cap(60))]
T100 = Annotated[str | None, BeforeValidator(_blank_none), AfterValidator(_cap(100))]
T200 = Annotated[str | None, BeforeValidator(_blank_none), AfterValidator(_cap(200))]
T500 = Annotated[str | None, BeforeValidator(_blank_none), AfterValidator(_cap(500))]


class LlmLine(BaseModel):
    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)

    description: Annotated[str, Field(max_length=500)] = ""
    hsn_sac: Annotated[str | None, Field(max_length=10)] = None
    quantity: Money = None
    unit: Annotated[str | None, Field(max_length=20)] = None
    unit_price: Money = None
    tax_rate: Money = None
    amount: Money = None

    @field_validator("description", mode="before")
    @classmethod
    def _desc(cls, v: Any) -> Any:
        return "" if v is None else v

    @field_validator("hsn_sac", mode="before")
    @classmethod
    def _hsn(cls, v: Any) -> Any:
        v = _blank_none(v)
        return None if v is None else str(v)


class LlmInvoice(BaseModel):
    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)

    vendor_name: T200 = None
    vendor_gstin: T20 = None
    vendor_address: T500 = None
    buyer_name: T200 = None
    buyer_gstin: T20 = None
    invoice_number: T60 = None
    place_of_supply: T100 = None
    invoice_date: Date = None
    due_date: Date = None
    currency: Annotated[str, Field(pattern=r"^[A-Z]{3}$")] = "INR"
    subtotal: Money = None
    cgst: Money = None
    sgst: Money = None
    igst: Money = None
    cess: Money = None
    discount: Money = None
    round_off: Money = None
    total: Money = None
    line_items: Annotated[list[LlmLine], Field(max_length=MAX_LINES)] = []
    confidence: dict[str, Annotated[float, Field(ge=0, le=1)]] = {}

    @field_validator("currency", mode="before")
    @classmethod
    def _cur(cls, v: Any) -> Any:
        return "INR" if v is None or v == "" else str(v).upper()

    @field_validator("confidence", mode="before")
    @classmethod
    def _conf(cls, v: Any) -> Any:
        if not isinstance(v, dict):
            return {}
        return {k: x for k, x in v.items() if k in HEADER_FIELDS and isinstance(x, int | float)}

    @field_validator("line_items", mode="before")
    @classmethod
    def _lines(cls, v: Any) -> Any:
        return [] if v is None else v
