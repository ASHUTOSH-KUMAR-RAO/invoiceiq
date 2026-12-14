from datetime import date
from decimal import Decimal

from pydantic import BaseModel


class Totals(BaseModel):
    processed: int
    processed_prev: int
    spend: Decimal
    spend_prev: Decimal
    pending_amount: Decimal
    pending_count: int
    overdue_amount: Decimal
    overdue_count: int
    paid_this_month: Decimal
    paid_this_month_count: int


class MonthPoint(BaseModel):
    month: str  # YYYY-MM
    amount: Decimal
    count: int


class VendorSpend(BaseModel):
    vendor_id: str | None
    name: str
    amount: Decimal
    count: int


class StatusPoint(BaseModel):
    status: str
    count: int
    amount: Decimal


class WeekPoint(BaseModel):
    start: date
    end: date
    approved: Decimal
    pending: Decimal
    count: int


class Cycle(BaseModel):
    sample: int
    median_hours: float | None
    p90_hours: float | None


class FieldCount(BaseModel):
    field: str
    count: int


class AiQuality(BaseModel):
    extracted: int
    auto_extracted_pct: float | None
    ai_count: int
    rules_count: int
    fallback_count: int
    most_corrected: list[FieldCount]


class IssueCount(BaseModel):
    code: str
    severity: str
    count: int


class Duplicates(BaseModel):
    caught: int
    caught_amount: Decimal
    saved_amount: Decimal


class Overview(BaseModel):
    date_from: date
    date_to: date
    totals: Totals
    spend_over_time: list[MonthPoint]
    top_vendors: list[VendorSpend]
    funnel: list[StatusPoint]
    upcoming: list[WeekPoint]
    approval_cycle: Cycle
    time_to_pay: Cycle
    ai_quality: AiQuality
    issues: list[IssueCount]
    duplicates: Duplicates


class GstBucket(BaseModel):
    key: str
    taxable: Decimal
    cgst: Decimal
    sgst: Decimal
    igst: Decimal
    cess: Decimal
    count: int


class GstExcluded(BaseModel):
    invoice_id: str
    invoice_number: str | None
    vendor_name: str | None
    vendor_gstin: str | None
    total: Decimal | None
    reason: str


class GstRate(BaseModel):
    rate: str
    taxable: Decimal
    tax: Decimal


class GstReport(BaseModel):
    month: str
    totals: GstBucket
    vendors: list[GstBucket]
    rates: list[GstRate]
    excluded: list[GstExcluded]
