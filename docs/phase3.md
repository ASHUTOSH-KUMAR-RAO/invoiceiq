# Phase 3: upload + OCR pipeline

Scope: upload, text extraction, previews, job queue and live progress. AI field extraction and validation are Phase 4; approvals are Phase 5.

## How a file moves
1. `POST /api/documents` checks the file (magic bytes, size, page count, encryption, corruption), strips image metadata, stores it under a random key, inserts a `QUEUED` row and returns at once (`202`).
2. An in-process worker claims jobs with `FOR UPDATE SKIP LOCKED` (`OCR_CONCURRENCY`, default 2). Each page uses the PDF text layer when it has one, otherwise it is rendered (pypdfium2), cleaned up (deskew, denoise, grayscale, contrast) and read by Tesseract (`eng+hin`).
3. WebP page previews and a thumbnail are stored; words are saved with confidence and a 0-1 bounding box.
4. Progress and stage (`Checking file`, `Reading pages`, `Running OCR`, `Creating previews`) stream to every open tab of the organization over SSE (`GET /api/documents/stream`). The client polls only while the stream is down.

## Decisions
| Decision | Why |
|---|---|
| Per-file results from `POST /documents` (`queued` / `duplicate` / `rejected`). A request where every file is rejected returns the matching 4xx, with the results in `error.details`. | The UI uploads one file per request for real progress bars, and still gets proper HTTP errors. |
| Duplicates ignore soft-deleted and `FAILED` documents. | A deleted or failed file should be re-uploadable. A per-(org, sha256) advisory lock makes concurrent identical uploads create one row. |
| Every role (`ADMIN`, `APPROVER`, `UPLOADER`) can upload and view; delete is admin or the uploader. | "Uploader and above" covers all three roles. |
| Stale-job recovery uses a heartbeat (written every 10 s), not "everything PROCESSING at startup". Threshold `STALE_JOB_SECONDS` = 180. | A rolling deploy must not steal jobs from a still-live instance. Crash-looping jobs are failed after `OCR_MAX_ATTEMPTS`. |
| Thread pool, not a process pool. | Tesseract is a subprocess and pdfium/Pillow release the GIL. PDFium isn't thread-safe, so its calls share one lock. |
| Deskew is a Pillow-only projection-profile search; no OpenCV/NumPy. | Keeps the image slim. The preview is generated from the deskewed page so word boxes line up. |
| SSE is read with `fetch` (not `EventSource`). | The access token lives in memory and goes in the `Authorization` header, never in a URL. Images and downloads are fetched as blobs for the same reason. |
| Word boxes are stored as 0-1 fractions of the page. | Independent of preview size/zoom; Phase 4 highlighting can reuse them directly. |
| Supabase Storage is called over REST with `httpx` (no SDK). | One fewer dependency; private bucket, service key stays on the server. |
| Event hub and upload rate limit are per process. | Fine for one Railway instance; see "Scaling" below. |

## Scaling notes
- Several API instances share the queue safely (SKIP LOCKED). Live SSE events only reach tabs connected to the instance that ran the job; the polling fallback covers the rest. Upgrade path: Postgres `LISTEN/NOTIFY` over `DIRECT_URL`.
- Soft-deleted documents keep their files in storage. A purge job can come later.

## Environment (server/.env)
`STORAGE_BACKEND` (`local`|`supabase`), `STORAGE_LOCAL_DIR`, `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `SUPABASE_BUCKET`, `MAX_UPLOAD_MB` (10), `MAX_PDF_PAGES` (20), `MAX_FILES_PER_REQUEST` (10), `UPLOAD_RATE_LIMIT` (`30/minute` per organization), `OCR_CONCURRENCY` (2), `OCR_PAGE_TIMEOUT` (60 s), `OCR_MAX_ATTEMPTS` (3), `OCR_LANGUAGES` (`eng+hin`, falls back to what is installed), `WORKER_ENABLED`.

## Testing Phase 3
Tesseract is needed for the OCR tests and for real runs. On Windows the simplest way is the Docker image, which has English + Hindi.

```powershell
docker compose up -d db
cd server
# full suite incl. real OCR (Linux, Tesseract eng+hin)
docker build --target test -t invoiceiq-server:test .
docker run --rm -e TEST_DATABASE_BASE=postgresql://invoiceiq:invoiceiq@host.docker.internal:5439 invoiceiq-server:test
# or locally (the 4 OCR tests skip when `tesseract` isn't installed)
uv run pytest; uv run ruff check .; uv run mypy app tests
```

Try it in the browser:
```powershell
cd server
docker build --target runtime -t invoiceiq-server:phase3 .
docker run -d --name invoiceiq-api -p 8000:8000 --env-file .env `
  -e DATABASE_URL=postgresql://invoiceiq:invoiceiq@host.docker.internal:5439/invoiceiq `
  -e DIRECT_URL=postgresql://invoiceiq:invoiceiq@host.docker.internal:5439/invoiceiq invoiceiq-server:phase3
cd ..\client; npm run dev        # http://localhost:5173 -> sign in -> Invoices
```
Browser tests (Playwright + axe; add `-e RATE_LIMIT_ENABLED=false` to the API container so the suite can register users):
```powershell
cd server; uv run python -m tests.samples ..\client\e2e\.samples   # generates the sample files
cd ..\client; npm run e2e
```
