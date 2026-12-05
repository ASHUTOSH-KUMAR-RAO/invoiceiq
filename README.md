# InvoiceIQ

AI invoice processing for accounts payable: upload invoice PDFs or photos, extract and validate the data, run approvals. **Phase 1: project setup and the "Ledger" design system.**

| Light | Dark |
|---|---|
| ![light](docs/screenshots/light-desktop.webp) | ![dark](docs/screenshots/dark-desktop.webp) |

## Stack
- **server/** Python 3.12, FastAPI, SQLAlchemy 2 (async) + asyncpg, Alembic, Pydantic v2, uv, pytest, ruff, mypy
- **client/** React + Vite + TypeScript, Tailwind v4, shadcn-style components (Radix), TanStack Query, Framer Motion, GSAP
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
| | `TRUST_PROXY` | `true` behind Railway/any proxy so client IPs are read from `X-Forwarded-For`. |
| client/.env | `VITE_API_URL` | API base path, `/api`. |
| | `VITE_PROXY_TARGET` | Dev proxy target (default `http://localhost:8000`). |

`.env` files are git-ignored. The server exits with a clear message if a required variable is missing.

## API conventions
Every response is `{ success, message, data, error }`. Errors carry `error: { code, details }`; unexpected errors never leak stack traces. Each response has an `X-Request-ID`.

## Deploy (later)
- Backend: `server/Dockerfile` + `server/railway.json` (runs `alembic upgrade head`, then uvicorn as PID 1).
- Frontend: `client/vercel.json`. Replace `YOUR-RAILWAY-APP` in the `/api` rewrite.

## Design system
Ledger paper (ruled lines, double red margin, grain) on cream / deep green-black. Emerald accent only for primary actions, focus rings and Approved/Paid. Fraunces (headings), Inter (body), JetBrains Mono with tabular numerals for all figures. Status marks always pair colour with an icon and a label.
