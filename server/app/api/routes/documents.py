import asyncio
import json
import re
from collections.abc import AsyncIterator
from typing import Annotated, Any

from fastapi import APIRouter, Depends, File, Query, Request, UploadFile
from fastapi.responses import Response, StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import AuthContext, get_context, require_role, uuid_or_404
from app.core.config import get_settings
from app.core.errors import AppError
from app.core.limiter import limiter, org_key
from app.db.session import get_session
from app.models import Document, DocumentStatus, Role
from app.schemas.document import DocumentDetailOut, DocumentOut, DocumentPageOut, UploadItemOut
from app.schemas.response import envelope
from app.services.documents import service
from app.services.documents.events import hub
from app.services.documents.storage import StorageError, get_storage

router = APIRouter(prefix="/documents", tags=["documents"])
uploader_up = require_role(Role.ADMIN, Role.APPROVER, Role.UPLOADER)  # every role may upload
Session = Annotated[AsyncSession, Depends(get_session)]
Ctx = Annotated[AuthContext, Depends(get_context)]

PRIVATE = {"Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff"}


@router.post("", status_code=202)
@limiter.limit(lambda: get_settings().upload_rate_limit, key_func=org_key)
async def upload(
    request: Request,
    session: Session,
    ctx: Annotated[AuthContext, Depends(uploader_up)],
    files: Annotated[list[UploadFile], File(description="PDF, JPG, PNG or WEBP")],
) -> dict[str, Any]:
    settings = get_settings()
    if not files:
        raise AppError("Choose at least one file.", status_code=400, code="no_files")
    if len(files) > settings.max_files_per_request:
        raise AppError(
            f"Upload at most {settings.max_files_per_request} files at a time.",
            status_code=400,
            code="too_many_files",
        )
    items: list[UploadItemOut] = []
    for f in files:
        data = await f.read(settings.max_upload_bytes + 1)  # never buffer more than the limit
        items.append(await service.upload_one(session, ctx, f.filename or "", data))
    payload = [i.model_dump(mode="json") for i in items]
    if all(i.outcome == "rejected" for i in items):
        first = items[0].error or {"code": "rejected", "message": "The file was rejected."}
        status = {"unsupported_type": 415, "file_too_large": 413}.get(first["code"], 422)
        raise AppError(first["message"], status_code=status, code=first["code"], details=payload)
    return envelope(True, "Upload received.", {"items": payload})


@router.get("")
async def list_(
    session: Session,
    ctx: Ctx,
    limit: int = Query(20, ge=1, le=service.PAGE_SIZE_MAX),
    cursor: str | None = None,
    status: DocumentStatus | None = None,
    q: str | None = Query(None, max_length=100),
) -> dict[str, Any]:
    rows, nxt = await service.list_documents(
        session, ctx.org.id, limit=limit, cursor=cursor, status=status, q=q
    )
    out = DocumentPageOut(items=[DocumentOut.of(d) for d in rows], next_cursor=nxt)
    return envelope(True, "ok", out.model_dump(mode="json"))


@router.get("/stream")
async def stream(request: Request, ctx: Ctx) -> StreamingResponse:
    """Server-Sent Events: live progress for every document in the caller's organization."""
    org_id = ctx.org.id
    deadline = get_settings().events_max_seconds  # the client reconnects with a fresh token

    async def events() -> AsyncIterator[str]:
        q = hub.subscribe(org_id)
        loop = asyncio.get_running_loop()
        end = loop.time() + deadline
        try:
            yield "retry: 3000\nevent: ready\ndata: {}\n\n"
            while (left := end - loop.time()) > 0:
                if await request.is_disconnected():
                    return
                try:
                    event = await asyncio.wait_for(q.get(), timeout=min(15, left))
                except TimeoutError:
                    yield ": keep-alive\n\n"
                    continue
                if (to := event.get("to")) and to != str(ctx.user.id):
                    continue  # a notification meant for someone else in the workspace
                yield f"event: {event['type']}\ndata: {json.dumps(event[event['type']])}\n\n"
        finally:
            hub.unsubscribe(org_id, q)

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"},
    )


@router.get("/{doc_id}")
async def detail(doc_id: str, session: Session, ctx: Ctx) -> dict[str, Any]:
    doc = await service.get_document(session, ctx.org.id, uuid_or_404(doc_id))
    pages = await service.get_pages(session, doc.id)
    return envelope(True, "ok", DocumentDetailOut.with_pages(doc, pages).model_dump(mode="json"))


async def _blob(key: str) -> bytes:
    try:
        return await get_storage().get(key)
    except StorageError:
        raise AppError("The file is unavailable.", status_code=404, code="file_missing") from None


@router.get("/{doc_id}/pages/{n}/image")
async def page_image(doc_id: str, n: int, session: Session, ctx: Ctx) -> Response:
    doc = await service.get_document(session, ctx.org.id, uuid_or_404(doc_id))
    page = next((p for p in await service.get_pages(session, doc.id) if p.page_number == n), None)
    if page is None:
        raise AppError("Page not found.", status_code=404, code="not_found")
    return Response(await _blob(page.image_key), media_type="image/webp", headers=PRIVATE)


@router.get("/{doc_id}/thumbnail")
async def thumbnail(doc_id: str, session: Session, ctx: Ctx) -> Response:
    doc = await service.get_document(session, ctx.org.id, uuid_or_404(doc_id))
    if doc.thumbnail_key is None:
        raise AppError("No thumbnail yet.", status_code=404, code="not_found")
    return Response(await _blob(doc.thumbnail_key), media_type="image/webp", headers=PRIVATE)


@router.get("/{doc_id}/file")
async def original(doc_id: str, session: Session, ctx: Ctx) -> Response:
    doc = await service.get_document(session, ctx.org.id, uuid_or_404(doc_id))
    ascii_name = re.sub(r"[^A-Za-z0-9._-]+", "_", doc.original_filename) or "invoice"
    return Response(
        await _blob(doc.storage_key),
        media_type=doc.content_type,
        headers={
            **PRIVATE,
            "Content-Disposition": f'attachment; filename="{ascii_name}"',
            "Content-Security-Policy": "sandbox",
        },
    )


@router.post("/{doc_id}/retry")
async def retry(
    doc_id: str, session: Session, ctx: Annotated[AuthContext, Depends(uploader_up)]
) -> dict[str, Any]:
    doc: Document = await service.retry(session, ctx.org.id, uuid_or_404(doc_id))
    return envelope(True, "Queued again.", DocumentOut.of(doc).model_dump(mode="json"))


@router.delete("/{doc_id}")
async def delete(doc_id: str, session: Session, ctx: Ctx) -> dict[str, Any]:
    await service.soft_delete(session, ctx, uuid_or_404(doc_id))
    return envelope(True, "Document deleted.")
