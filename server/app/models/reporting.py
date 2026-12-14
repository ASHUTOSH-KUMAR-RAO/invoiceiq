import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import DateTime, ForeignKey, String, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.models.invoice import Json


class TallySettings(Base):
    """Ledger names used when exporting purchase vouchers; one row per organization."""

    __tablename__ = "tally_settings"

    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), primary_key=True
    )
    company_name: Mapped[str | None] = mapped_column(String(100), nullable=True)
    voucher_type: Mapped[str] = mapped_column(String(60), default="Purchase")
    purchase_ledger: Mapped[str] = mapped_column(String(100), default="Purchase")
    cgst_ledger: Mapped[str] = mapped_column(String(100), default="Input CGST")
    sgst_ledger: Mapped[str] = mapped_column(String(100), default="Input SGST")
    igst_ledger: Mapped[str] = mapped_column(String(100), default="Input IGST")
    cess_ledger: Mapped[str] = mapped_column(String(100), default="Input Cess")
    round_off_ledger: Mapped[str] = mapped_column(String(100), default="Round Off")
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class SavedView(Base):
    """A named set of invoice-list filters that belongs to one user in one workspace."""

    __tablename__ = "saved_views"
    __table_args__ = (UniqueConstraint("user_id", "organization_id", "name", name="uq_view_name"),)

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), index=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(String(60))
    filters: Mapped[dict[str, Any]] = mapped_column(Json)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
