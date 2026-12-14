# InvoiceIQ

AI invoice processing for accounts payable: upload invoice PDFs or photos, extract and validate the data, run approvals, and see spend, GST input credit and exports (Excel, Tally). **Phase 6: analytics dashboard, GST report and exports** (see [docs/phase6.md](docs/phase6.md)); earlier: [docs/phase3.md](docs/phase3.md) uploads and OCR.

| Invoices | Word boxes on a page |
|---|---|
| ![invoices](docs/screenshots/phase3-invoices-1280-light.webp) | ![detail](docs/screenshots/phase3-detail-word-boxes-1280-light.webp) |

## Stack
- **server/** Python 3.12, FastAPI, SQLAlchemy 2 (async) + asyncpg, Alembic, Pydantic v2, uv, pytest, ruff, mypy
- **client/** React + Vite + TypeScript, Tailwind v4, shadcn-style components (Radix), TanStack Query, Framer Motion, GSAP
- **OCR** pdfplumber (digital PDFs), pypdfium2 + Pillow + Tesseract `eng`/`hin` (scans, photos); jobs queued in PostgreSQL
- **DB** PostgreSQL 16 (Docker locally, Supabase later)

## Run locally (Windows, PowerShell)
Prerequisites: Node 20+, [uv](https://docs.astral.sh/uv/), Docker Desktop.

```powershell
npm run install:all          # client deps + server venv
Copy-Item server\.env.example server\.env
Copy-Item client\.env.example client\.env
npm run db:up                # Postgres on localhost:5439
npm run server:migrate       # create tables
npm run server:dev           # API  -> http://localhost:8000/api/health
npm run client:dev           # App  -> http://localhost:5173  (second terminal)
```

## Checks
```powershell
npm run server:test; npm run server:lint; npm run server:typecheck
npm run client:test; npm --prefix client run lint; npm run client:build
```

## Environment variables
| File | Variable | Purpose |
|---|---|---|
| server/.env | `DATABASE_URL` | Async connection (`postgresql+asyncpg://…`; plain `postgresql://` is auto-converted). Required. |
| | `DIRECT_URL` | Non-pooled URL for Alembic (falls back to `DATABASE_URL`). |
| | `CLIENT_URL` | Comma-separated allowed origins for CORS (trailing slashes ignored). |
| | `JWT_SECRET` | HS256 signing key, 32+ chars. Required. `python -c "import secrets; print(secrets.token_urlsafe(48))"` |
| | `ENVIRONMENT` | `production` makes the refresh cookie `Secure` and hides API docs. |
| | `TRUST_PROXY` | `true` behind Railway/any proxy so client IPs are read from `X-Forwarded-For`. |
| | Phase 3 | Storage, upload limits and OCR settings: see [docs/phase3.md](docs/phase3.md). |
| client/.env | `VITE_API_URL` | API base path, `/api`. |
| | `VITE_PROXY_TARGET` | Dev proxy target (default `http://localhost:8000`). |

`.env` files are git-ignored. The server exits with a clear message if a required variable is missing.

## Auth model
- **Access token**: JWT, 15 min, kept in memory by the client (never in storage). **Refresh token**: opaque, 7 days, `httpOnly` + `SameSite=Lax` cookie scoped to `/api/auth`, stored hashed, single-use with rotation. Presenting a used token revokes all of that user's sessions.
- `/auth/refresh` and `/auth/logout` reject requests whose `Origin`/`Referer` is not in `CLIENT_URL`.
- The active workspace is carried in the access token; every query is scoped to it and roles are checked against the database on each request.
- Roles: `ADMIN` (team + settings), `APPROVER`, `UPLOADER`. A workspace can never lose its last admin.
- Invitations are single-use links (7 days). Email delivery isn't built yet: the admin copies the link.
- Rate limits: login 10/min, register 5/min, invitations 10/min per IP.

## Server tests
Auth tests use a real Postgres database `invoiceiq_test` on the Docker instance (`npm run db:up` first); the test run creates it automatically.

## API conventions
Every response is `{ success, message, data, error }`. Errors carry `error: { code, details }`; unexpected errors never leak stack traces. Each response has an `X-Request-ID`.

## Deploy (later)
- Backend: `server/Dockerfile` + `server/railway.json` (runs `alembic upgrade head`, then uvicorn as PID 1).
- Frontend: `client/vercel.json`. Replace `YOUR-RAILWAY-APP` in the `/api` rewrite.

## Design system
Ledger paper (ruled lines, double red margin, grain) on cream / deep green-black. Emerald accent only for primary actions, focus rings and Approved/Paid. Fraunces (headings), Inter (body), JetBrains Mono with tabular numerals for all figures. Status marks always pair colour with an icon and a label.

## Phase 7A: landing page

Public landing, security, privacy and terms pages ship as a separate, prerendered bundle with a one-click demo sign-in, SEO tags, self-hosted fonts and a Lighthouse-checked mobile score. See [docs/phase7a.md](docs/phase7a.md).
