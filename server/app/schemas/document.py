import uuid
from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict

from app.models import Document, DocumentPage, DocumentStatus, OcrEngine


class UploaderOut(BaseModel):
    id: uuid.UUID
    name: str


class DocumentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    original_filename: str
    content_type: str
    size_bytes: int
    page_count: int
    status: DocumentStatus
    progress: int
    stage: str | None
    error_code: str | None
    error_message: str | None
    ocr_engine: OcrEngine | None
    ocr_confidence: float | None
    has_thumbnail: bool
    uploaded_by: UploaderOut | None
    created_at: datetime
    started_at: datetime | None
    completed_at: datetime | None

    @classmethod
    def of(cls, d: Document) -> "DocumentOut":
        return cls(
            id=d.id,
            original_filename=d.original_filename,
            content_type=d.content_type,
            size_bytes=d.size_bytes,
            page_count=d.page_count,
            status=d.status,
            progress=d.progress,
            stage=d.stage,
            error_code=d.error_code,
            error_message=d.error_message,
            ocr_engine=d.ocr_engine,
            ocr_confidence=d.ocr_confidence,
            has_thumbnail=d.thumbnail_key is not None,
            uploaded_by=UploaderOut(id=d.uploader.id, name=d.uploader.name) if d.uploader else None,
            created_at=d.created_at,
            started_at=d.started_at,
            completed_at=d.completed_at,
        )


class PageOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    page_number: int
    width: int
    height: int
    text: str
    engine: OcrEngine
    confidence: float | None
    words: list[dict[str, Any]]


class DocumentDetailOut(DocumentOut):
    pages: list[PageOut]

    @classmethod
    def with_pages(cls, d: Document, pages: list[DocumentPage]) -> "DocumentDetailOut":
        base = DocumentOut.of(d).model_dump()
        return cls(**base, pages=[PageOut.model_validate(p) for p in pages])


class UploadItemOut(BaseModel):
    filename: str
    outcome: str  # "queued" | "duplicate" | "rejected"
    document: DocumentOut | None = None
    existing_document: DocumentOut | None = None
    error: dict[str, str] | None = None


class DocumentPageOut(BaseModel):
    items: list[DocumentOut]
    next_cursor: str | None
