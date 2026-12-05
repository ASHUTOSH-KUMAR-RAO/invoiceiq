"""PostgreSQL-backed job queue with an in-process async worker.

Jobs are `documents` rows in status QUEUED. Workers claim one with FOR UPDATE SKIP LOCKED, so any
number of processes can share the queue without double-processing. CPU-heavy work runs in a thread
pool so the event loop (and the API) stays responsive. A heartbeat marks live jobs; PROCESSING jobs
whose heartbeat stopped (crash, deploy) are put back in the queue at startup and by a reaper.
"""

import asyncio
import contextlib
import logging
import statistics
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from typing import Any

from sqlalchemy import delete, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.orm import lazyload

from app.core.config import Settings, get_settings
from app.core.security import utcnow
from app.db.session import _sessionmaker
from app.models import Document, DocumentPage, DocumentStatus, Invoice, InvoiceStatus, OcrEngine
from app.schemas.document import DocumentOut
from app.services import overdue
from app.services.documents.events import hub
from app.services.documents.files import Kind
from app.services.documents.ocr import (
    DocumentReader,
    OcrError,
    OcrTimeout,
    PageResult,
    make_thumbnail,
)
from app.services.documents.storage import Storage, StorageError, get_storage, new_key
from app.services.invoices.extract import run_extraction

log = logging.getLogger("app.worker")

HEARTBEAT_SECONDS = 10
KIND_BY_TYPE: dict[str, Kind] = {
    "application/pdf": "pdf",
    "image/jpeg": "jpeg",
    "image/png": "png",
    "image/webp": "webp",
}
FAILED_MESSAGE = "We couldn't process this file after several tries. You can retry it."


class Worker:
    def __init__(
        self,
        settings: Settings | None = None,
        maker: async_sessionmaker[AsyncSession] | None = None,
        storage: Storage | None = None,
    ) -> None:
        self.settings = settings or get_settings()
        self.maker = maker or _sessionmaker()
        self.storage = storage or get_storage()
        self.pool = ThreadPoolExecutor(self.settings.ocr_concurrency, thread_name_prefix="ocr")
        self._wake = asyncio.Event()
        self._tasks: list[asyncio.Task[None]] = []

    # ── lifecycle ──
    async def start(self) -> None:
        await self.recover_stale()
        loops = [self._loop() for _ in range(self.settings.ocr_concurrency)]
        self._tasks = [
            asyncio.create_task(c)
            for c in (*loops, self._reaper(), self._backfill(), self._scheduler())
        ]
        log.info("worker started", extra={"concurrency": self.settings.ocr_concurrency})

    async def stop(self) -> None:
        for t in self._tasks:
            t.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)
        self.pool.shutdown(wait=False, cancel_futures=True)

    def wake(self) -> None:
        self._wake.set()

    async def _idle(self) -> None:
        with contextlib.suppress(TimeoutError):
            await asyncio.wait_for(self._wake.wait(), self.settings.worker_poll_seconds)
        self._wake.clear()

    async def _loop(self) -> None:
        while True:
            try:
                if not await self.run_once():
                    await self._idle()
            except asyncio.CancelledError:
                raise
            except Exception:
                log.exception("worker loop error")
                await asyncio.sleep(2)

    async def _backfill(self) -> None:
        """Documents read before field extraction existed get their invoice, a few at a time."""
        async with self.maker() as s:
            ids = (
                (
                    await s.execute(
                        select(Document.id)
                        .outerjoin(Invoice, Invoice.id == Document.id)
                        .where(
                            Document.status == DocumentStatus.OCR_DONE,
                            Document.deleted_at.is_(None),
                            Invoice.id.is_(None),
                        )
                        .limit(50)
                    )
                )
                .scalars()
                .all()
            )
        for doc_id in ids:
            await run_extraction(doc_id, settings=self.settings, maker=self.maker)

    async def _scheduler(self) -> None:
        """Daily jobs. Every instance ticks; the database decides which one does the work."""
        while True:
            try:
                await overdue.run_daily(self.maker)
            except asyncio.CancelledError:
                raise
            except Exception:
                log.exception("overdue check failed")
            await asyncio.sleep(self.settings.overdue_check_seconds)

    async def _reaper(self) -> None:
        while True:
            await asyncio.sleep(HEARTBEAT_SECONDS * 2)
            try:
                await self.recover_stale()
            except Exception:
                log.exception("stale-job recovery failed")

    # ── queue ──
    async def claim(self) -> tuple[uuid.UUID, uuid.UUID] | None:
        """Atomically take the oldest runnable job. Returns (document_id, organization_id)."""
        now = utcnow()
        async with self.maker() as s:
            doc = (
                await s.execute(
                    select(Document)
                    .options(lazyload(Document.uploader))
                    .where(
                        Document.status == DocumentStatus.QUEUED,
                        Document.deleted_at.is_(None),
                        or_(Document.run_after.is_(None), Document.run_after <= now),
                    )
                    .order_by(Document.created_at)
                    .limit(1)
                    .with_for_update(skip_locked=True, of=Document)
                )
            ).scalar_one_or_none()
            if doc is None:
                return None
            doc.status = DocumentStatus.PROCESSING
            doc.attempts += 1
            doc.started_at = now
            doc.heartbeat_at = now
            doc.run_after = None
            doc.progress, doc.stage = 0, "Checking file"
            doc.error_code = doc.error_message = None
            await s.commit()
            return doc.id, doc.organization_id

    async def recover_stale(self) -> int:
        """Re-queue PROCESSING jobs whose worker vanished; give up on jobs that keep crashing."""
        cutoff = utcnow() - timedelta(seconds=self.settings.stale_job_seconds)
        stale = (
            Document.status == DocumentStatus.PROCESSING,
            or_(Document.heartbeat_at.is_(None), Document.heartbeat_at < cutoff),
        )
        async with self.maker() as s:
            gave_up = await s.execute(
                update(Document)
                .where(*stale, Document.attempts >= self.settings.ocr_max_attempts)
                .values(
                    status=DocumentStatus.FAILED,
                    stage="Failed",
                    error_code="processing_failed",
                    error_message=FAILED_MESSAGE,
                    completed_at=utcnow(),
                )
                .returning(Document.id)
            )
            requeued = await s.execute(
                update(Document)
                .where(*stale)
                .values(status=DocumentStatus.QUEUED, progress=0, stage="Queued")
                .returning(Document.id)
            )
            n = len(gave_up.all()) + len(requeued.all())
            # An extraction whose process died: let the user re-run it rather than spin forever.
            await s.execute(
                update(Invoice)
                .where(Invoice.status == InvoiceStatus.EXTRACTING, Invoice.updated_at < cutoff)
                .values(
                    status=InvoiceStatus.FAILED,
                    stage=None,
                    error_message="Extraction was interrupted. You can try again.",
                )
            )
            await s.commit()
        if n:
            log.warning("recovered stale jobs", extra={"count": n})
            self.wake()
        return n

    async def run_once(self) -> bool:
        claimed = await self.claim()
        if claimed is None:
            return False
        doc_id, org_id = claimed
        beat = asyncio.create_task(self._beat(doc_id))
        try:
            await self._process(doc_id, org_id)
        except asyncio.CancelledError:  # graceful shutdown: hand the job back, uncounted
            await asyncio.shield(self._requeue(doc_id, org_id, delay=0, count=False))
            raise
        except OcrError as exc:
            await self._fail(doc_id, org_id, exc.code, exc.message)
        except Exception as exc:
            await self._transient(doc_id, org_id, exc)
        finally:
            beat.cancel()
        return True

    async def _beat(self, doc_id: uuid.UUID) -> None:
        while True:
            await asyncio.sleep(HEARTBEAT_SECONDS)
            async with self.maker() as s:
                await s.execute(
                    update(Document).where(Document.id == doc_id).values(heartbeat_at=utcnow())
                )
                await s.commit()

    # ── state changes (each one publishes an event to the org's open tabs) ──
    async def _update(self, doc_id: uuid.UUID, org_id: uuid.UUID, **values: Any) -> None:
        async with self.maker() as s:
            await s.execute(
                update(Document)
                .where(Document.id == doc_id)
                .values(heartbeat_at=utcnow(), **values)
            )
            await s.commit()
            doc = await s.get(Document, doc_id)
        if doc is not None:
            hub.publish(
                org_id,
                {"type": "document", "document": DocumentOut.of(doc).model_dump(mode="json")},
            )

    async def _fail(self, doc_id: uuid.UUID, org_id: uuid.UUID, code: str, message: str) -> None:
        log.warning("job failed", extra={"document_id": str(doc_id), "code": code})
        await self._update(
            doc_id,
            org_id,
            status=DocumentStatus.FAILED,
            stage="Failed",
            error_code=code,
            error_message=message,
            completed_at=utcnow(),
        )

    async def _requeue(
        self, doc_id: uuid.UUID, org_id: uuid.UUID, delay: float, count: bool = True
    ) -> None:
        values: dict[str, Any] = {
            "status": DocumentStatus.QUEUED,
            "progress": 0,
            "stage": "Queued" if delay == 0 else "Retrying",
            "run_after": utcnow() + timedelta(seconds=delay) if delay else None,
        }
        if not count:
            values["attempts"] = Document.attempts - 1
        await self._update(doc_id, org_id, **values)

    async def _transient(self, doc_id: uuid.UUID, org_id: uuid.UUID, exc: Exception) -> None:
        async with self.maker() as s:
            attempts = (
                await s.execute(select(Document.attempts).where(Document.id == doc_id))
            ).scalar_one()
        log.warning(
            "job error", extra={"document_id": str(doc_id), "attempt": attempts, "error": repr(exc)}
        )
        if attempts < self.settings.ocr_max_attempts:
            await self._requeue(doc_id, org_id, delay=5 * 2 ** (attempts - 1))
            self.wake()
        elif isinstance(exc, OcrTimeout):
            await self._fail(doc_id, org_id, "ocr_timeout", "Reading this file took too long.")
        else:
            await self._fail(doc_id, org_id, "processing_failed", FAILED_MESSAGE)

    # ── the job itself ──
    async def _run(self, fn: Any, *args: Any) -> Any:
        return await asyncio.get_running_loop().run_in_executor(self.pool, fn, *args)

    async def _process(self, doc_id: uuid.UUID, org_id: uuid.UUID) -> None:
        async with self.maker() as s:
            doc = await s.get(Document, doc_id)
            if doc is None or doc.deleted_at is not None:
                return
            storage_key, content_type = doc.storage_key, doc.content_type
            old = (
                (
                    await s.execute(
                        select(DocumentPage.image_key).where(DocumentPage.document_id == doc_id)
                    )
                )
                .scalars()
                .all()
            )
            old_thumb = doc.thumbnail_key

        await self._update(doc_id, org_id, progress=5, stage="Checking file")
        data = await self.storage.get(storage_key)
        reader: DocumentReader = await self._run(DocumentReader, data, KIND_BY_TYPE[content_type])
        results: list[PageResult] = []
        try:
            n = reader.page_count
            for i in range(n):
                ocr = await self._run(reader.needs_ocr, i)
                await self._update(
                    doc_id,
                    org_id,
                    progress=10 + 70 * i // n,
                    stage="Running OCR" if ocr else "Reading pages",
                )
                results.append(await self._run(reader.read_page, i))
        finally:
            await self._run(reader.close)

        await self._update(doc_id, org_id, progress=82, stage="Creating previews")
        keys = [new_key(org_id, "webp") for _ in results]
        thumb_key = new_key(org_id, "webp")
        for i, (key, page) in enumerate(zip(keys, results, strict=True)):
            await self.storage.put(key, page.preview, "image/webp")
            await self._update(doc_id, org_id, progress=82 + 16 * (i + 1) // len(results))
        thumb = await self._run(make_thumbnail, results[0].preview)
        await self.storage.put(thumb_key, thumb, "image/webp")

        ocr_pages = [p for p in results if p.engine == OcrEngine.TESSERACT]
        confs = [w["confidence"] for p in ocr_pages for w in p.words]
        async with self.maker() as s:
            await s.execute(delete(DocumentPage).where(DocumentPage.document_id == doc_id))
            s.add_all(
                DocumentPage(
                    document_id=doc_id,
                    page_number=p.number,
                    width=p.width,
                    height=p.height,
                    image_key=key,
                    text=p.text,
                    words=p.words,
                    engine=p.engine,
                    confidence=p.confidence,
                )
                for key, p in zip(keys, results, strict=True)
            )
            await s.commit()
        ocr_confidence = (
            round(statistics.fmean(confs), 1) if confs else (None if ocr_pages else 100.0)
        )
        await self._update(
            doc_id,
            org_id,
            status=DocumentStatus.OCR_DONE,
            progress=100,
            stage="Done",
            ocr_engine=OcrEngine.TESSERACT if ocr_pages else OcrEngine.PDF_TEXT,
            ocr_confidence=ocr_confidence,
            thumbnail_key=thumb_key,
            completed_at=utcnow(),
        )
        # Next queue step. Never raises: if it fails the document is still read and viewable.
        await run_extraction(doc_id, settings=self.settings, maker=self.maker)
        leftovers = [*old, *([old_thumb] if old_thumb else [])]  # previews of a failed attempt
        for stale_key in leftovers:
            with contextlib.suppress(StorageError):
                await self.storage.delete(stale_key)


current: Worker | None = None


def wake_worker() -> None:
    if current is not None:
        current.wake()


async def start_worker() -> None:
    global current
    current = Worker()
    await current.start()


async def stop_worker() -> None:
    global current
    if current is not None:
        await current.stop()
        current = None
