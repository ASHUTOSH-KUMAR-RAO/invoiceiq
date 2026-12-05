# Phase 4: AI field extraction, validation and review

Scope: fields from OCR text, GST validation, the review screen. Approvals, audit log and comments are Phase 5.

## Pipeline
`OCR_DONE` -> next queue step in the same worker job (heartbeat covers it) -> `Invoice` row `EXTRACTING`
("Extracting fields" -> "Validating", streamed over the existing SSE as `invoice` events) -> `NEEDS_REVIEW` / `READY_FOR_APPROVAL`.
`run_extraction` never raises: a failure marks only the invoice `FAILED` (Re-extract button). Upload, OCR and viewing are untouched.

1. Rules pre-pass (`rules.py`): GSTIN/PAN, Indian dates and amounts, labelled fields, line rows where qty x rate = amount.
2. Groq (`llm.py`): JSON mode, validated by Pydantic (`schema.py`). Invalid output retried once, timeout retried once, 429/5xx back off (honours `Retry-After`), 3 calls max, then the rules result is used and the reason is stored (`fallback_reason`).
3. Locate (`locate.py`): every value is matched to OCR words (exact, then fuzzy) -> page + 0-1 bounding box. Equal amounts (CGST = SGST) get separate occurrences; totals prefer the lowest match.
4. Confidence (`confidence.py`): 50% model certainty + 30% OCR word confidence + 20% rules agreement (GSTIN checksum, regex cross-check). Not found in the text: capped at 0.55.
5. Validate (`validation.py`, pure) -> issues; status NEEDS_REVIEW if an open ERROR or open low-confidence required field.

## Decisions
| Decision | Why |
|---|---|
| Model `openai/gpt-oss-120b` (`GROQ_MODEL`). `llama-3.3-70b-versatile`, my first choice, was gone from the Groq `/models` list on 2026-12-05. | Chosen from the live list. `reasoning_effort=low`. |
| JSON mode + Pydantic, not `json_schema`. | `json_schema` support differs per model; our own validation is the real gate either way. |
| `httpx` against the OpenAI-compatible endpoint, no Groq SDK. | One fewer dependency, trivial to mock at the transport. |
| Invoice id = document id. | `/invoices/{id}` works for both; one-to-one is structural. |
| Injection: invoice text is only ever a JSON string value (`{"invoice_text": ...}`); system prompt says it is untrusted data. Extra keys the model returns are ignored. Output is validated, never executed. | Defence in depth: the worst a poisoned invoice can do is produce wrong values, which validation and review catch. |
| Cache key `sha256:model:prompt_version`, scoped per organization. Re-extract bypasses it. | Cross-tenant cache sharing would leak data. |
| Per-org limit (`AI_ORG_PER_MINUTE`, 20) and global concurrency (`AI_CONCURRENCY`, 4) are in-process. Over the limit -> rules fallback, not an error. | Upgrade to a shared store when running several API instances. |
| Roles: every role can view, edit, re-extract. Mark as reviewed and resolve warning need ADMIN or APPROVER. | The person who typed it in should not also sign it off. |
| Edits set field confidence to 1.0 (source USER). Sending an unchanged value "confirms" it without a correction. | Lets the user clear "Check this". |
| `FieldCorrection.ai_value` is always the originally extracted value (`ai_snapshot`), not the previous edit. | Correct accuracy measurement. |
| Resolved warnings survive re-validation (matched by code + field). Marking reviewed resolves open low-confidence warnings. | Edits must not resurrect what the reviewer already accepted. |
| Severities: ERROR = missing required, GSTIN invalid, tax-type mismatch, unequal CGST/SGST, lines != subtotal, total mismatch, future date, due < invoice, same vendor + number. WARNING = line math, rate off-slab, tax vs rates, low-confidence required, same vendor + total + date. | Anything that can be wrong without being broken is a WARNING and can be resolved with a note. |
| Autosave 1.1 s after typing (live re-validation) + Ctrl/Cmd+S; navigation guarded by a data router `useBlocker` + `beforeunload`. | "Live re-validation" needs the server; the guard covers the gap. |
| Highlight boxes are pointer shortcuts (`aria-hidden`); the keyboard path is the field itself plus "Show on document". | WCAG 2.2 target size for tiny boxes; same function without a second tab stop per box. |
| Per-line field metadata (confidence/box) is not stored, only header fields. | Line items are validated by arithmetic; the table is editable in full. |
| Documents read before Phase 4 are extracted at worker start (50 at a time) or via "Extract fields". | No stranded data. |

## Environment (server/.env)
`GROQ_API_KEY` (optional; without it the rule-based extractor is used and the UI shows a hint), `GROQ_MODEL`, `GROQ_TIMEOUT` (45), `AI_MAX_ATTEMPTS` (3), `AI_BACKOFF_SECONDS` (1), `AI_CONCURRENCY` (4), `AI_ORG_PER_MINUTE` (20), `AI_MAX_CHARS` (24000), `LOW_CONFIDENCE` (0.6).

## API
`GET /api/invoices` (cursor; `status`, `vendor_id`, `date_from/to`, `min_amount/max_amount`, `q`), `GET /api/invoices/summary`, `GET /api/invoices/vendors`, `GET|PATCH /api/invoices/{id}`, `POST /re-extract`, `POST /mark-reviewed`, `POST /issues/{issueId}/resolve`.

## Accuracy (`uv run python -m tests.accuracy`)
5 generated invoices (intra/inter-state, Indian grouping, discount + round-off, short years), 15 header fields each, 7 line rows. Rules: 75/75, 7/7. Groq `openai/gpt-oss-120b`: 75/75, 7/7. These are clean generated text layers: scans and unusual layouts will score lower, so treat this as a regression check, not a benchmark. `FieldCorrection` rows are what to measure real accuracy with.

## Testing
```powershell
docker compose up -d db
cd server; uv run pytest; uv run ruff check .; uv run mypy app tests
cd ..\client; npm test; npx tsc -b; npx oxlint
# browser (API in Docker for Tesseract; empty GROQ_API_KEY = rules mode)
cd ..\server; uv run python -m tests.samples ..\client\e2e\.samples
docker build --target runtime -t invoiceiq-server:phase4 .
docker run -d --name invoiceiq-api -p 8000:8000 --env-file .env -e GROQ_API_KEY= -e RATE_LIMIT_ENABLED=false `
  -e DATABASE_URL=postgresql://invoiceiq:invoiceiq@host.docker.internal:5439/invoiceiq `
  -e DIRECT_URL=postgresql://invoiceiq:invoiceiq@host.docker.internal:5439/invoiceiq invoiceiq-server:phase4
cd ..\client; npm run dev; npm run e2e
```
Screenshots: `docs/phase4/*.webp`.
