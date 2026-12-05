import asyncio
import io
import shutil
import threading
import time
import uuid
from collections.abc import AsyncIterator
from datetime import timedelta
from typing import Any

import httpx
import pytest
from httpx import AsyncClient
from PIL import Image
from sqlalchemy import select, text

from app.core.config import get_settings
from app.core.limiter import limiter
from app.core.security import utcnow
from app.db.session import _sessionmaker
from app.models import Document, DocumentPage, DocumentStatus
from app.services.documents import ocr as ocr_module
from app.services.documents.events import hub
from app.services.documents.storage import LocalStorage, StorageError, SupabaseStorage, get_storage
from app.services.documents.worker import Worker
from tests import samples
from tests.conftest import Maker, bearer, signup
from tests.test_workspace import team  # noqa: F401  (fixture)

needs_tesseract = pytest.mark.skipif(
    shutil.which("tesseract") is None, reason="tesseract binary not installed"
)


# ───────────────────────── helpers ─────────────────────────
async def upload(
    c: AsyncClient, session: dict[str, Any], *files: tuple[str, bytes]
) -> httpx.Response:
    return await c.post(
        "/api/documents",
        files=[("files", (name, data, "application/octet-stream")) for name, data in files],
        headers=bearer(session),
    )


async def upload_ok(c: AsyncClient, session: dict[str, Any], name: str, data: bytes) -> str:
    r = await upload(c, session, (name, data))
    assert r.status_code == 202, r.text
    item = r.json()["data"]["items"][0]
    assert item["outcome"] == "queued", item
    return str(item["document"]["id"])


@pytest.fixture
async def worker() -> AsyncIterator[Worker]:
    w = Worker()
    yield w
    w.pool.shutdown(wait=False)


async def process(w: Worker) -> None:
    assert await w.run_once()


async def clear_backoff() -> None:
    async with _sessionmaker()() as s:
        await s.execute(text("UPDATE documents SET run_after = NULL"))
        await s.commit()


async def doc_row(doc_id: str) -> Document:
    async with _sessionmaker()() as s:
        d = await s.get(Document, uuid.UUID(doc_id))
        assert d is not None
        return d


async def pages_of(doc_id: str) -> list[DocumentPage]:
    async with _sessionmaker()() as s:
        rows = await s.execute(
            select(DocumentPage)
            .where(DocumentPage.document_id == uuid.UUID(doc_id))
            .order_by(DocumentPage.page_number)
        )
        return list(rows.scalars())


async def insert_doc(session: dict[str, Any], **kw: Any) -> Document:
    me = session["me"]
    values: dict[str, Any] = {
        "organization_id": uuid.UUID(me["active_organization"]["id"]),
        "uploaded_by": uuid.UUID(me["user"]["id"]),
        "original_filename": "a.pdf",
        "content_type": "application/pdf",
        "size_bytes": 10,
        "sha256": uuid.uuid4().hex * 2,
        "page_count": 1,
        "storage_key": "x/y.pdf",
        "status": DocumentStatus.QUEUED,
    }
    async with _sessionmaker()() as s:
        d = Document(**{**values, **kw})
        s.add(d)
        await s.commit()
        await s.refresh(d)
        return d


def unique_pdf(tag: str) -> bytes:
    return samples.digital_pdf(lines=[f"unique invoice {tag} " * 3])


# ───────────────────────── upload validation ─────────────────────────
async def test_rejects_wrong_type_by_magic_bytes_not_extension(client: AsyncClient) -> None:
    s = await signup(client)
    r = await upload(client, s, ("invoice.pdf", b"MZ\x90\x00 this is really an executable"))
    assert r.status_code == 415
    assert r.json()["error"]["code"] == "unsupported_type"
    r = await upload(client, s, ("notes.txt", b"hello world"))
    assert r.json()["error"]["code"] == "unsupported_type"


async def test_accepts_by_content_even_with_wrong_extension(client: AsyncClient) -> None:
    s = await signup(client)
    doc_id = await upload_ok(client, s, "scan.txt", samples.digital_pdf())
    assert (await doc_row(doc_id)).content_type == "application/pdf"


async def test_empty_and_oversized_files(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    s = await signup(client)
    assert (await upload(client, s, ("a.pdf", b""))).json()["error"]["code"] == "empty_file"
    monkeypatch.setattr(get_settings(), "max_upload_mb", 1)
    big = samples.digital_pdf() + b"\0" * (1024 * 1024 + 10)
    r = await upload(client, s, ("big.pdf", big))
    assert r.status_code == 413
    assert r.json()["error"]["code"] == "file_too_large"


async def test_page_limit(client: AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    s = await signup(client)
    monkeypatch.setattr(get_settings(), "max_pdf_pages", 2)
    r = await upload(client, s, ("three.pdf", samples.digital_pdf(pages=3)))
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "too_many_pages"
    await upload_ok(client, s, "two.pdf", samples.digital_pdf(pages=2))


async def test_encrypted_and_broken_files(client: AsyncClient) -> None:
    s = await signup(client)
    enc = await upload(client, s, ("locked.pdf", samples.digital_pdf(password="secret")))
    assert enc.status_code == 422
    assert enc.json()["error"]["code"] == "encrypted_pdf"
    broken = {
        "broken.pdf": b"%PDF-1.4\nthis is not a pdf at all",
        "broken.png": b"\x89PNG\r\n\x1a\n" + b"garbage" * 20,
        "broken.jpg": b"\xff\xd8\xff\xe0" + b"garbage" * 20,
    }
    for name, data in broken.items():
        r = await upload(client, s, (name, data))
        assert r.json()["error"]["code"] == "corrupt_file", name


async def test_exif_stripped_and_orientation_applied(client: AsyncClient) -> None:
    s = await signup(client)
    original = samples.jpeg_with_exif()
    assert len(Image.open(io.BytesIO(original)).getexif()) > 0
    doc_id = await upload_ok(client, s, "photo.jpg", original)
    stored = (await client.get(f"/api/documents/{doc_id}/file", headers=bearer(s))).content
    img = Image.open(io.BytesIO(stored))
    assert len(img.getexif()) == 0 and "exif" not in img.info
    assert img.size == (300, 600)  # 600x300 rotated by orientation=6


async def test_storage_keys_are_random_and_filenames_sanitised(client: AsyncClient) -> None:
    s = await signup(client)
    r = await upload(client, s, ("../../etc/passwd invoice.pdf", samples.digital_pdf()))
    doc = r.json()["data"]["items"][0]["document"]
    row = await doc_row(doc["id"])
    assert doc["original_filename"] == "passwd invoice.pdf"
    assert "passwd" not in row.storage_key and ".." not in row.storage_key
    assert row.storage_key.startswith(f"{row.organization_id}/")


async def test_multi_file_upload_reports_each_file(client: AsyncClient) -> None:
    s = await signup(client)
    r = await upload(client, s, ("ok.pdf", samples.digital_pdf()), ("bad.pdf", b"nope"))
    assert r.status_code == 202
    items = r.json()["data"]["items"]
    assert [i["outcome"] for i in items] == ["queued", "rejected"]
    assert items[1]["error"]["code"] == "unsupported_type"


async def test_too_many_files(client: AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    s = await signup(client)
    monkeypatch.setattr(get_settings(), "max_files_per_request", 1)
    r = await upload(client, s, ("a.pdf", unique_pdf("a")), ("b.pdf", unique_pdf("b")))
    assert r.json()["error"]["code"] == "too_many_files"


async def test_declared_body_size_is_capped_before_parsing(client: AsyncClient) -> None:
    r = await client.post(
        "/api/documents",
        content=b"x",
        headers={"Content-Length": str(10**9), "Content-Type": "x/y"},
    )
    assert r.status_code == 413


# ───────────────────────── duplicates ─────────────────────────
async def test_duplicate_links_to_existing_document(client: AsyncClient) -> None:
    s = await signup(client)
    pdf = samples.digital_pdf()
    first = await upload_ok(client, s, "one.pdf", pdf)
    r = await upload(client, s, ("renamed-copy.pdf", pdf))
    assert r.status_code == 202
    item = r.json()["data"]["items"][0]
    assert item["outcome"] == "duplicate" and item["document"] is None
    assert item["existing_document"]["id"] == first
    listing = (await client.get("/api/documents", headers=bearer(s))).json()["data"]["items"]
    assert len(listing) == 1  # nothing new queued


async def test_duplicates_are_per_organization_and_ignore_deleted(
    client: AsyncClient, make_client: Maker
) -> None:
    pdf = samples.digital_pdf()
    a = await signup(client, "a@a.com", "Org A")
    other = await make_client()
    b = await signup(other, "b@b.com", "Org B")
    first = await upload_ok(client, a, "x.pdf", pdf)
    await upload_ok(other, b, "x.pdf", pdf)  # same bytes, different org: not a duplicate
    assert (await client.delete(f"/api/documents/{first}", headers=bearer(a))).status_code == 200
    await upload_ok(client, a, "x.pdf", pdf)  # a deleted original doesn't block a re-upload


async def test_concurrent_identical_uploads_create_one_document(client: AsyncClient) -> None:
    s = await signup(client)
    pdf = samples.digital_pdf()
    results = await asyncio.gather(*(upload(client, s, ("same.pdf", pdf)) for _ in range(4)))
    outcomes = sorted(r.json()["data"]["items"][0]["outcome"] for r in results)
    assert outcomes == ["duplicate"] * 3 + ["queued"]


# ───────────────────────── OCR pipeline ─────────────────────────
async def test_digital_pdf_uses_text_layer(client: AsyncClient, worker: Worker) -> None:
    s = await signup(client)
    doc_id = await upload_ok(client, s, "inv.pdf", samples.digital_pdf(pages=2))
    await process(worker)
    d = await doc_row(doc_id)
    assert d.status == DocumentStatus.OCR_DONE and d.progress == 100
    assert d.ocr_engine == "PDF_TEXT" and d.ocr_confidence == 100.0
    assert d.thumbnail_key and d.completed_at and d.started_at
    pages = await pages_of(doc_id)
    assert [p.page_number for p in pages] == [1, 2]
    assert "INV-2026-0042" in pages[0].text and "page 2" in pages[1].text
    word = next(w for w in pages[0].words if w["text"] == "TAX")
    x0, y0, x1, y1 = word["bbox"]
    assert 0 <= x0 < x1 <= 1 and 0 <= y0 < y1 <= 1 and word["confidence"] == 100.0
    assert y0 < 0.2  # the heading sits near the top of the page


async def test_previews_are_webp_and_private(client: AsyncClient, worker: Worker) -> None:
    s = await signup(client)
    doc_id = await upload_ok(client, s, "inv.pdf", samples.digital_pdf())
    await process(worker)
    h = bearer(s)
    r = await client.get(f"/api/documents/{doc_id}/pages/1/image", headers=h)
    assert r.status_code == 200 and r.headers["content-type"] == "image/webp"
    assert Image.open(io.BytesIO(r.content)).format == "WEBP"
    assert r.headers["x-content-type-options"] == "nosniff"
    t = await client.get(f"/api/documents/{doc_id}/thumbnail", headers=h)
    assert Image.open(io.BytesIO(t.content)).width <= 320
    missing = await client.get(f"/api/documents/{doc_id}/pages/2/image", headers=h)
    assert missing.status_code == 404
    assert (await client.get(f"/api/documents/{doc_id}/pages/1/image")).status_code == 401


@needs_tesseract
async def test_scanned_image_goes_through_tesseract(client: AsyncClient, worker: Worker) -> None:
    s = await signup(client)
    doc_id = await upload_ok(client, s, "scan.png", samples.scanned_png())
    await process(worker)
    d = await doc_row(doc_id)
    assert d.status == DocumentStatus.OCR_DONE and d.ocr_engine == "TESSERACT"
    assert d.ocr_confidence and d.ocr_confidence > 60
    (page,) = await pages_of(doc_id)
    assert "0042" in page.text
    assert page.words and all(0 <= c <= 1 for w in page.words for c in w["bbox"])
    assert {"text", "confidence", "bbox"} <= set(page.words[0])


@needs_tesseract
async def test_skewed_scan_is_straightened_before_ocr(client: AsyncClient, worker: Worker) -> None:
    s = await signup(client)
    doc_id = await upload_ok(client, s, "tilted.png", samples.scanned_png(rotate=4))
    await process(worker)
    (page,) = await pages_of(doc_id)
    assert "TOTAL" in page.text.upper() and "12500" in page.text.replace(",", "")


@needs_tesseract
async def test_pdf_without_text_layer_is_ocrd(client: AsyncClient, worker: Worker) -> None:
    s = await signup(client)
    doc_id = await upload_ok(client, s, "scan.pdf", samples.image_only_pdf())
    await process(worker)
    assert (await doc_row(doc_id)).ocr_engine == "TESSERACT"
    (page,) = await pages_of(doc_id)
    assert page.engine == "TESSERACT" and "INVOICE" in page.text.upper()


@needs_tesseract
async def test_engine_is_chosen_per_page(client: AsyncClient, worker: Worker) -> None:
    s = await signup(client)
    doc_id = await upload_ok(client, s, "mixed.pdf", samples.mixed_pdf())
    await process(worker)
    p1, p2 = await pages_of(doc_id)
    assert (p1.engine, p2.engine) == ("PDF_TEXT", "TESSERACT")
    assert (await doc_row(doc_id)).ocr_engine == "TESSERACT"


def test_skew_estimate_recovers_the_rotation() -> None:
    tilted = samples.scanned_image().rotate(3.0, fillcolor="white")
    assert ocr_module.estimate_skew(tilted) == pytest.approx(-3.0, abs=0.6)
    assert ocr_module.estimate_skew(samples.scanned_image()) == 0.0


def test_preprocess_returns_clean_grayscale() -> None:
    out = ocr_module.prepare_for_ocr(samples.scanned_image(size=(600, 300)))
    assert out.mode == "L" and out.width >= 1500


# ───────────────────────── live progress ─────────────────────────
async def test_progress_stages_are_published(client: AsyncClient, worker: Worker) -> None:
    s = await signup(client)
    org = uuid.UUID(s["me"]["active_organization"]["id"])
    q = hub.subscribe(org)
    await upload_ok(client, s, "inv.pdf", samples.digital_pdf())
    await process(worker)
    raw = []
    while not q.empty():
        raw.append(q.get_nowait())
    events = [e["document"] for e in raw if e["type"] == "document"]
    stages = [e["stage"] for e in events]
    # Phase 4: the next queue step announces its own progress on the same stream.
    steps = [e["invoice"]["stage"] for e in raw if e["type"] == "invoice"]
    assert "Extracting fields" in steps and "Validating" in steps, steps
    for expected in ("Queued", "Checking file", "Reading pages", "Creating previews", "Done"):
        assert expected in stages, stages
    progress = [e["progress"] for e in events]
    assert progress == sorted(progress) and progress[-1] == 100
    hub.unsubscribe(org, q)


async def test_sse_stream_delivers_events(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    s = await signup(client)
    org = uuid.UUID(s["me"]["active_organization"]["id"])
    monkeypatch.setattr(get_settings(), "events_max_seconds", 1)

    async def publish_soon() -> None:
        while not hub._subs.get(org):
            await asyncio.sleep(0.02)
        hub.publish(org, {"type": "document", "document": {"id": "abc", "progress": 42}})

    task = asyncio.create_task(publish_soon())
    async with client.stream("GET", "/api/documents/stream", headers=bearer(s)) as r:
        assert r.headers["content-type"].startswith("text/event-stream")
        body = (await r.aread()).decode()
    await task
    assert "event: ready" in body and 'event: document\ndata: {"id": "abc"' in body
    assert not hub._subs  # the subscriber is removed when the stream ends


async def test_sse_requires_auth(client: AsyncClient) -> None:
    assert (await client.get("/api/documents/stream")).status_code == 401


async def test_sse_is_scoped_to_the_organization(
    client: AsyncClient, make_client: Maker, monkeypatch: pytest.MonkeyPatch
) -> None:
    a = await signup(client, "a@a.com", "Org A")
    other = await make_client()
    b = await signup(other, "b@b.com", "Org B")
    monkeypatch.setattr(get_settings(), "events_max_seconds", 1)
    org_a = uuid.UUID(a["me"]["active_organization"]["id"])

    async def publish_to_a() -> None:
        while len(hub._subs) < 1:
            await asyncio.sleep(0.02)
        hub.publish(org_a, {"type": "document", "document": {"id": "only-for-a"}})

    task = asyncio.create_task(publish_to_a())
    async with other.stream("GET", "/api/documents/stream", headers=bearer(b)) as r:
        body = (await r.aread()).decode()
    await task
    assert "only-for-a" not in body


# ───────────────────────── job queue ─────────────────────────
async def test_claim_never_hands_one_job_to_two_workers(client: AsyncClient) -> None:
    s = await signup(client)
    for _ in range(5):
        await insert_doc(s)
    workers = [Worker() for _ in range(8)]
    claims = await asyncio.gather(*(w.claim() for w in workers))
    got = [c[0] for c in claims if c]
    assert len(got) == 5 and len(set(got)) == 5
    for w in workers:
        w.pool.shutdown(wait=False)


async def test_worker_runs_jobs_in_parallel_up_to_the_limit(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    s = await signup(client)
    for i in range(6):
        await upload_ok(client, s, f"{i}.pdf", unique_pdf(str(i)))
    live = peak = 0
    lock = threading.Lock()
    real = ocr_module.DocumentReader.read_page

    def slow(self: ocr_module.DocumentReader, index: int) -> ocr_module.PageResult:
        nonlocal live, peak
        with lock:
            live += 1
            peak = max(peak, live)
        time.sleep(0.3)
        with lock:
            live -= 1
        return real(self, index)

    monkeypatch.setattr(ocr_module.DocumentReader, "read_page", slow)
    monkeypatch.setattr(get_settings(), "ocr_concurrency", 2)
    w = Worker()
    await w.start()
    try:
        async with asyncio.timeout(30):
            while await _unfinished():
                await asyncio.sleep(0.1)
    finally:
        await w.stop()
    assert peak == 2


async def _unfinished() -> int:
    async with _sessionmaker()() as sess:
        result = await sess.execute(
            text("SELECT count(*) FROM documents WHERE status <> 'OCR_DONE'")
        )
        return int(result.scalar_one())


async def test_transient_error_is_retried_then_succeeds(
    client: AsyncClient, worker: Worker, monkeypatch: pytest.MonkeyPatch
) -> None:
    s = await signup(client)
    doc_id = await upload_ok(client, s, "inv.pdf", samples.digital_pdf())
    real_get, calls = worker.storage.get, 0

    async def flaky(key: str) -> bytes:
        nonlocal calls
        calls += 1
        if calls == 1:
            raise StorageError("blip")
        return await real_get(key)

    monkeypatch.setattr(worker.storage, "get", flaky)
    await process(worker)
    d = await doc_row(doc_id)
    assert d.status == DocumentStatus.QUEUED and d.stage == "Retrying" and d.attempts == 1
    assert d.run_after and d.run_after > utcnow()
    assert not await worker.run_once()  # backing off: not runnable yet
    await clear_backoff()
    await process(worker)
    d = await doc_row(doc_id)
    assert d.status == DocumentStatus.OCR_DONE and d.attempts == 2


async def test_gives_up_after_max_attempts_and_manual_retry_works(
    client: AsyncClient, worker: Worker, monkeypatch: pytest.MonkeyPatch
) -> None:
    s = await signup(client)
    doc_id = await upload_ok(client, s, "inv.pdf", samples.digital_pdf())
    real_get = worker.storage.get

    async def broken(key: str) -> bytes:
        raise StorageError("down")

    monkeypatch.setattr(worker.storage, "get", broken)
    for _ in range(get_settings().ocr_max_attempts):
        await clear_backoff()
        await process(worker)
    d = await doc_row(doc_id)
    assert d.status == DocumentStatus.FAILED and d.error_code == "processing_failed"

    monkeypatch.setattr(worker.storage, "get", real_get)
    r = await client.post(f"/api/documents/{doc_id}/retry", headers=bearer(s))
    assert r.status_code == 200 and r.json()["data"]["status"] == "QUEUED"
    await process(worker)
    assert (await doc_row(doc_id)).status == DocumentStatus.OCR_DONE
    again = await client.post(f"/api/documents/{doc_id}/retry", headers=bearer(s))
    assert again.status_code == 409 and again.json()["error"]["code"] == "not_retryable"


async def test_permanent_error_fails_immediately(
    client: AsyncClient, worker: Worker, monkeypatch: pytest.MonkeyPatch
) -> None:
    s = await signup(client)
    doc_id = await upload_ok(client, s, "inv.pdf", samples.digital_pdf())

    def boom(self: ocr_module.DocumentReader, index: int) -> ocr_module.PageResult:
        raise ocr_module.OcrError("ocr_unavailable", "The OCR engine is not installed.")

    monkeypatch.setattr(ocr_module.DocumentReader, "read_page", boom)
    await process(worker)
    d = await doc_row(doc_id)
    assert d.status == DocumentStatus.FAILED and d.error_code == "ocr_unavailable"
    assert d.attempts == 1


async def test_page_timeout_is_transient_then_reported(
    client: AsyncClient, worker: Worker, monkeypatch: pytest.MonkeyPatch
) -> None:
    s = await signup(client)
    doc_id = await upload_ok(client, s, "inv.pdf", samples.digital_pdf())

    def slow(self: ocr_module.DocumentReader, index: int) -> ocr_module.PageResult:
        raise ocr_module.OcrTimeout

    monkeypatch.setattr(ocr_module.DocumentReader, "read_page", slow)
    await process(worker)
    assert (await doc_row(doc_id)).status == DocumentStatus.QUEUED  # retried first
    monkeypatch.setattr(get_settings(), "ocr_max_attempts", 1)
    await clear_backoff()
    await process(worker)
    assert (await doc_row(doc_id)).error_code == "ocr_timeout"


async def test_stuck_processing_jobs_are_recovered(client: AsyncClient, worker: Worker) -> None:
    s = await signup(client)
    old = utcnow() - timedelta(minutes=10)
    crashed = await insert_doc(s, status=DocumentStatus.PROCESSING, heartbeat_at=old, attempts=1)
    exhausted = await insert_doc(s, status=DocumentStatus.PROCESSING, heartbeat_at=old, attempts=3)
    alive = await insert_doc(s, status=DocumentStatus.PROCESSING, heartbeat_at=utcnow(), attempts=1)
    assert await worker.recover_stale() == 2
    assert (await doc_row(str(crashed.id))).status == DocumentStatus.QUEUED
    failed = await doc_row(str(exhausted.id))
    assert failed.status == DocumentStatus.FAILED and failed.error_code == "processing_failed"
    assert (await doc_row(str(alive.id))).status == DocumentStatus.PROCESSING


async def test_recovered_job_completes(client: AsyncClient, worker: Worker) -> None:
    s = await signup(client)
    doc_id = await upload_ok(client, s, "inv.pdf", samples.digital_pdf())
    async with _sessionmaker()() as sess:  # simulate: claimed, then the process died
        await sess.execute(
            text(
                "UPDATE documents SET status='PROCESSING', attempts=1, "
                "heartbeat_at = now() - interval '1 hour'"
            )
        )
        await sess.commit()
    await worker.recover_stale()
    await process(worker)
    assert (await doc_row(doc_id)).status == DocumentStatus.OCR_DONE


async def test_worker_start_recovers_jobs_left_by_a_crash(client: AsyncClient) -> None:
    s = await signup(client)
    old = utcnow() - timedelta(minutes=10)
    doc = await insert_doc(s, status=DocumentStatus.PROCESSING, heartbeat_at=old, attempts=1)
    w = Worker()
    await w.start()
    try:
        row = await doc_row(str(doc.id))
        # either waiting in the queue again, or already picked up with a fresh heartbeat
        assert row.status != DocumentStatus.PROCESSING or (
            row.heartbeat_at and row.heartbeat_at > old
        )
        assert row.status != DocumentStatus.FAILED
    finally:
        await w.stop()


async def test_deleted_documents_are_not_processed(client: AsyncClient, worker: Worker) -> None:
    s = await signup(client)
    doc_id = await upload_ok(client, s, "inv.pdf", samples.digital_pdf())
    await client.delete(f"/api/documents/{doc_id}", headers=bearer(s))
    assert not await worker.run_once()


# ───────────────────────── listing ─────────────────────────
async def test_list_pagination_filter_and_search(client: AsyncClient) -> None:
    s = await signup(client)
    base = utcnow()
    for i in range(5):
        await insert_doc(
            s,
            original_filename=f"invoice_{i}.pdf" if i else "100%_discount.pdf",
            created_at=base + timedelta(seconds=i),
            status=DocumentStatus.FAILED if i == 3 else DocumentStatus.QUEUED,
        )
    h = bearer(s)

    async def names(url: str) -> list[str]:
        items = (await client.get(url, headers=h)).json()["data"]["items"]
        return [d["original_filename"] for d in items]

    p1 = (await client.get("/api/documents?limit=2", headers=h)).json()["data"]
    assert [d["original_filename"] for d in p1["items"]] == ["invoice_4.pdf", "invoice_3.pdf"]
    url2 = f"/api/documents?limit=2&cursor={p1['next_cursor']}"
    p2 = (await client.get(url2, headers=h)).json()["data"]
    assert [d["original_filename"] for d in p2["items"]] == ["invoice_2.pdf", "invoice_1.pdf"]
    url3 = f"/api/documents?limit=2&cursor={p2['next_cursor']}"
    p3 = (await client.get(url3, headers=h)).json()["data"]
    assert len(p3["items"]) == 1 and p3["next_cursor"] is None
    assert await names("/api/documents?status=FAILED") == ["invoice_3.pdf"]
    assert await names("/api/documents?q=INVOICE_2") == ["invoice_2.pdf"]
    assert await names("/api/documents?q=%25") == [
        "100%_discount.pdf"
    ]  # LIKE wildcards are literal
    assert (await client.get("/api/documents?cursor=nonsense", headers=h)).status_code == 400
    assert (await client.get("/api/documents?status=BOGUS", headers=h)).status_code == 422


# ───────────────────────── access control ─────────────────────────
async def test_every_role_can_upload_and_view(team: dict[str, Any]) -> None:  # noqa: F811
    ids = {}
    for role, (c, sess) in team.items():
        ids[role] = await upload_ok(c, sess, f"{role}.pdf", unique_pdf(role))
    for c, sess in team.values():
        listing = (await c.get("/api/documents", headers=bearer(sess))).json()["data"]["items"]
        assert len(listing) == 3  # every member sees the whole workspace
        got = await c.get(f"/api/documents/{ids['ADMIN']}", headers=bearer(sess))
        assert got.status_code == 200


async def test_delete_permissions(team: dict[str, Any]) -> None:  # noqa: F811
    admin_c, admin = team["ADMIN"]
    up_c, uploader = team["UPLOADER"]
    ap_c, approver = team["APPROVER"]
    admins_doc = await upload_ok(admin_c, admin, "a.pdf", unique_pdf("admin"))
    mine = await upload_ok(up_c, uploader, "u.pdf", unique_pdf("uploader"))

    def delete(c: AsyncClient, who: dict[str, Any], doc_id: str) -> Any:
        return c.delete(f"/api/documents/{doc_id}", headers=bearer(who))

    assert (await delete(up_c, uploader, admins_doc)).status_code == 403
    assert (await delete(ap_c, approver, mine)).status_code == 403
    assert (await delete(up_c, uploader, mine)).status_code == 200  # the uploader's own file
    assert (await delete(admin_c, admin, admins_doc)).status_code == 200
    # soft delete: gone from list and detail, row kept
    assert (await admin_c.get(f"/api/documents/{mine}", headers=bearer(admin))).status_code == 404
    listing = (await admin_c.get("/api/documents", headers=bearer(admin))).json()["data"]["items"]
    assert listing == []
    assert (await doc_row(mine)).deleted_at is not None


async def test_unauthenticated_requests_are_rejected(client: AsyncClient) -> None:
    some = uuid.uuid4()
    for method, url in [
        ("get", "/api/documents"),
        ("get", f"/api/documents/{some}"),
        ("get", f"/api/documents/{some}/file"),
        ("post", f"/api/documents/{some}/retry"),
        ("delete", f"/api/documents/{some}"),
    ]:
        assert (await client.request(method, url)).status_code == 401, url
    r = await client.post("/api/documents", files=[("files", ("a.pdf", samples.digital_pdf()))])
    assert r.status_code == 401


async def test_cross_organization_isolation(
    client: AsyncClient, make_client: Maker, worker: Worker
) -> None:
    a = await signup(client, "a@a.com", "Org A")
    other = await make_client()
    b = await signup(other, "b@b.com", "Org B")
    doc_id = await upload_ok(client, a, "secret.pdf", samples.digital_pdf())
    await process(worker)
    h = bearer(b)
    for method, url in [
        ("get", f"/api/documents/{doc_id}"),
        ("get", f"/api/documents/{doc_id}/file"),
        ("get", f"/api/documents/{doc_id}/pages/1/image"),
        ("get", f"/api/documents/{doc_id}/thumbnail"),
        ("post", f"/api/documents/{doc_id}/retry"),
        ("delete", f"/api/documents/{doc_id}"),
    ]:
        assert (await other.request(method, url, headers=h)).status_code == 404, url
    assert (await other.get("/api/documents", headers=h)).json()["data"]["items"] == []
    assert (await doc_row(doc_id)).deleted_at is None
    assert (await client.get(f"/api/documents/{doc_id}", headers=bearer(a))).status_code == 200


async def test_original_download_is_an_attachment(client: AsyncClient) -> None:
    s = await signup(client)
    pdf = samples.digital_pdf()
    doc_id = await upload_ok(client, s, 'we"ird name.pdf', pdf)
    r = await client.get(f"/api/documents/{doc_id}/file", headers=bearer(s))
    assert r.content == pdf and r.headers["content-type"] == "application/pdf"
    disposition = r.headers["content-disposition"]
    assert disposition.startswith("attachment;") and disposition.count('"') == 2
    assert r.headers["x-content-type-options"] == "nosniff"


async def test_upload_rate_limit_is_per_organization(
    client: AsyncClient, make_client: Maker, monkeypatch: pytest.MonkeyPatch
) -> None:
    a = await signup(client, "a@a.com", "Org A")
    other = await make_client()
    b = await signup(other, "b@b.com", "Org B")
    monkeypatch.setattr(get_settings(), "upload_rate_limit", "2/minute")
    monkeypatch.setattr(limiter, "enabled", True)
    limiter.reset()
    for _ in range(2):
        assert (await upload(client, a, ("x.pdf", b"nope"))).status_code == 415
    r = await upload(client, a, ("x.pdf", b"nope"))
    assert r.status_code == 429 and r.json()["error"]["code"] == "rate_limited"
    assert (await upload(other, b, ("x.pdf", b"nope"))).status_code == 415


# ───────────────────────── storage backends ─────────────────────────
async def test_local_storage_round_trip_and_traversal_guard(tmp_path: Any) -> None:
    st = LocalStorage(str(tmp_path))
    await st.put("org/abc.bin", b"data", "application/octet-stream")
    assert await st.get("org/abc.bin") == b"data"
    await st.delete("org/abc.bin")
    with pytest.raises(StorageError):
        await st.get("org/abc.bin")
    with pytest.raises(StorageError):
        await st.put("../escape.bin", b"x", "x/y")


async def test_supabase_storage_talks_to_a_private_bucket() -> None:
    seen: list[tuple[str, str, str | None]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append((request.method, request.url.path, request.headers.get("authorization")))
        return httpx.Response(200, content=b"blob")

    st = SupabaseStorage("https://proj.supabase.co", "service-key", "invoices")
    st._http = httpx.AsyncClient(
        base_url="https://proj.supabase.co/storage/v1/object",
        headers={"Authorization": "Bearer service-key"},
        transport=httpx.MockTransport(handler),
    )
    await st.put("org/k.webp", b"1", "image/webp")
    assert await st.get("org/k.webp") == b"blob"
    await st.delete("org/k.webp")
    assert seen == [
        ("POST", "/storage/v1/object/invoices/org/k.webp", "Bearer service-key"),
        ("GET", "/storage/v1/object/authenticated/invoices/org/k.webp", "Bearer service-key"),
        ("DELETE", "/storage/v1/object/invoices/org/k.webp", "Bearer service-key"),
    ]


def test_storage_backend_defaults_to_local() -> None:
    get_storage.cache_clear()
    assert isinstance(get_storage(), LocalStorage)
