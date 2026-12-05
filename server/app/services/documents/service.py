import asyncio
import base64
import binascii
import uuid
from datetime import datetime

from sqlalchemy import and_, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import AuthContext
from app.core.errors import AppError
from app.core.security import utcnow
from app.models import Document, DocumentPage, DocumentStatus, Role
from app.schemas.document import DocumentOut, UploadItemOut
from app.services import audit
from app.services.documents.events import hub
from app.services.documents.files import clean_filename, validate_upload
from app.services.documents.storage import StorageError, get_storage, new_key
from app.services.documents.worker import wake_worker

PAGE_SIZE_MAX = 50


def _publish(doc: Document) -> None:
    hub.publish(
        doc.organization_id,
        {"type": "document", "document": DocumentOut.of(doc).model_dump(mode="json")},
    )


async def get_document(session: AsyncSession, org_id: uuid.UUID, doc_id: uuid.UUID) -> Document:
    """Every lookup is scoped to the caller's organization: other tenants' ids are just 404s."""
    doc = (
        await session.execute(
            select(Document).where(
                Document.id == doc_id,
                Document.organization_id == org_id,
                Document.deleted_at.is_(None),
            )
        )
    ).scalar_one_or_none()
    if doc is None:
        raise AppError("Document not found.", status_code=404, code="not_found")
    return doc


# ───────────────────────── upload ─────────────────────────
async def upload_one(
    session: AsyncSession, ctx: AuthContext, filename: str, data: bytes
) -> UploadItemOut:
    name = clean_filename(filename)
    try:
        valid = await asyncio.to_thread(validate_upload, data)
    except AppError as exc:
        return UploadItemOut(
            filename=name, outcome="rejected", error={"code": exc.code, "message": exc.message}
        )

    org_id = ctx.org.id
    # Serialize concurrent uploads of the same file within an organization.
    await session.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:k, 0))"),
        {"k": f"{org_id}:{valid.sha256}"},
    )
    existing = (
        await session.execute(
            select(Document)
            .where(
                Document.organization_id == org_id,
                Document.sha256 == valid.sha256,
                Document.deleted_at.is_(None),
                Document.status != DocumentStatus.FAILED,
            )
            .order_by(Document.created_at)
            .limit(1)
        )
    ).scalar_one_or_none()
    if existing is not None:
        out = DocumentOut.of(existing)
        await session.rollback()  # releases the advisory lock
        return UploadItemOut(filename=name, outcome="duplicate", existing_document=out)

    key = new_key(org_id, valid.extension)
    try:
        await get_storage().put(key, valid.data, valid.content_type)
    except StorageError:
        await session.rollback()
        raise AppError(
            "File storage is unavailable right now. Try again shortly.",
            status_code=503,
            code="storage_unavailable",
        ) from None
    doc = Document(
        organization_id=org_id,
        uploaded_by=ctx.user.id,
        original_filename=name,
        content_type=valid.content_type,
        size_bytes=valid.original_size,
        sha256=valid.sha256,
        page_count=valid.page_count,
        storage_key=key,
        status=DocumentStatus.QUEUED,
        progress=0,
        stage="Queued",
    )
    session.add(doc)
    await session.flush()
    audit.record(
        session,
        org_id=org_id,
        actor=ctx.user,
        action="invoice.uploaded",
        entity_type="invoice",
        entity_id=doc.id,
        label=name,
        after={"file": name},
    )
    await session.commit()
    await session.refresh(doc)
    _publish(doc)
    wake_worker()
    return UploadItemOut(filename=name, outcome="queued", document=DocumentOut.of(doc))


# ───────────────────────── list ─────────────────────────
def _encode_cursor(created_at: datetime, doc_id: uuid.UUID) -> str:
    return base64.urlsafe_b64encode(f"{created_at.isoformat()}|{doc_id}".encode()).decode()


def _decode_cursor(cursor: str) -> tuple[datetime, uuid.UUID]:
    try:
        raw = base64.urlsafe_b64decode(cursor.encode()).decode()
        ts, _, ident = raw.partition("|")
        return datetime.fromisoformat(ts), uuid.UUID(ident)
    except (ValueError, binascii.Error, UnicodeDecodeError):
        raise AppError("Invalid cursor.", status_code=400, code="bad_cursor") from None


async def list_documents(
    session: AsyncSession,
    org_id: uuid.UUID,
    *,
    limit: int,
    cursor: str | None,
    status: DocumentStatus | None,
    q: str | None,
) -> tuple[list[Document], str | None]:
    limit = max(1, min(limit, PAGE_SIZE_MAX))
    stmt = select(Document).where(Document.organization_id == org_id, Document.deleted_at.is_(None))
    if status:
        stmt = stmt.where(Document.status == status)
    if q and q.strip():
        escaped = q.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        stmt = stmt.where(Document.original_filename.ilike(f"%{escaped}%", escape="\\"))
    if cursor:
        ts, ident = _decode_cursor(cursor)
        stmt = stmt.where(
            or_(
                Document.created_at < ts,
                and_(Document.created_at == ts, Document.id < ident),
            )
        )
    rows = list(
        (
            await session.execute(
                stmt.order_by(Document.created_at.desc(), Document.id.desc()).limit(limit + 1)
            )
        )
        .scalars()
        .unique()
    )
    more = len(rows) > limit
    rows = rows[:limit]
    return rows, _encode_cursor(rows[-1].created_at, rows[-1].id) if more and rows else None


async def get_pages(session: AsyncSession, doc_id: uuid.UUID) -> list[DocumentPage]:
    return list(
        (
            await session.execute(
                select(DocumentPage)
                .where(DocumentPage.document_id == doc_id)
                .order_by(DocumentPage.page_number)
            )
        ).scalars()
    )


# ───────────────────────── retry / delete ─────────────────────────
async def retry(session: AsyncSession, org_id: uuid.UUID, doc_id: uuid.UUID) -> Document:
    doc = await get_document(session, org_id, doc_id)
    if doc.status != DocumentStatus.FAILED:
        raise AppError(
            "Only failed documents can be retried.", status_code=409, code="not_retryable"
        )
    doc.status, doc.progress, doc.stage = DocumentStatus.QUEUED, 0, "Queued"
    doc.attempts, doc.run_after = 0, None
    doc.error_code = doc.error_message = None
    doc.completed_at = None
    await session.commit()
    _publish(doc)
    wake_worker()
    return doc


async def soft_delete(session: AsyncSession, ctx: AuthContext, doc_id: uuid.UUID) -> None:
    doc = await get_document(session, ctx.org.id, doc_id)
    if ctx.role != Role.ADMIN and doc.uploaded_by != ctx.user.id:
        raise AppError(
            "Only an admin or the person who uploaded this can delete it.",
            status_code=403,
            code="forbidden",
        )
    doc.deleted_at = utcnow()
    audit.record(
        session,
        org_id=ctx.org.id,
        actor=ctx.user,
        action="invoice.deleted",
        entity_type="invoice",
        entity_id=doc.id,
        label=doc.original_filename,
        before={"deleted": False},
        after={"deleted": True},
    )
    await session.commit()
    hub.publish(doc.organization_id, {"type": "deleted", "document": {"id": str(doc.id)}})
