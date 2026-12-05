import uuid
from datetime import datetime

from pydantic import BaseModel

from app.models import Notification


class NotificationOut(BaseModel):
    id: uuid.UUID
    kind: str
    title: str
    body: str
    invoice_id: uuid.UUID | None
    read: bool
    created_at: datetime

    @classmethod
    def of(cls, n: Notification) -> "NotificationOut":
        return cls(
            id=n.id,
            kind=n.kind,
            title=n.title,
            body=n.body,
            invoice_id=n.invoice_id,
            read=n.read_at is not None,
            created_at=n.created_at,
        )
