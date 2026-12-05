# Phase 5: approval workflow, vendors, audit log, comments, notifications

## Decisions
- **State machine** in `server/app/services/invoices/flow.py` is the only place transitions are defined. Every transition writes an `invoice_events` row (who, when, why).
- **Approval rules** are tiers per org (default: up to ₹50,000 = 1 approval; above = 2, one an admin). The tier is frozen on the invoice at submit time. If an admin must approve and the last slot is left, only an admin can take it.
- **Separation of duties** applies to approving: the uploader, the reviewer and the submitter cannot approve. Reject is open to any approver or admin and needs a reason (3+ characters).
- ADMIN counts as an approver. Hold is allowed from Ready, Pending and Approved; releasing needs a new submit (new approval round).
- Fields are locked in Pending, Approved, Paid and On hold. Editing a Rejected invoice reopens it to Needs review.
- **Payments**: ADMIN only; date, method (NEFT/RTGS/UPI/Cheque/Other) and reference; no partial payments.
- **Audit log** is append-only: no FKs, a DB trigger rejects UPDATE and DELETE, entries are written in the same transaction as the change; IP and user agent come from the request middleware. Read-only, ADMIN-only API with filters.
- **Notifications** are stored per user, pushed over the existing SSE stream, and emailed through the Resend HTTP API (httpx) only when `RESEND_API_KEY` is set and the user has email on. The daily overdue job claims a row in `scheduled_jobs` inside the same transaction as its inserts, so it runs once per day however many workers run.
- **Vendors**: spend = Approved + Paid invoices. Merge keeps the source row as a redirect (`merged_into_id`), so later invoices with its GSTIN land on the surviving vendor.
- A popover (new dep `@radix-ui/react-popover`) is used for the bell, because a menu may only contain menu items.

## Env
`RESEND_API_KEY`, `RESEND_FROM`, `RESEND_BASE_URL` (optional), `DUE_SOON_DAYS` (7), `OVERDUE_CHECK_SECONDS` (900). See `server/.env.example`.

## Test it
1. `docker start invoiceiq-db`, then `cd server && alembic upgrade head && uvicorn app.main:app`; `cd client && npm run dev`.
2. Register, invite an Approver and an Uploader (Team page), accept the invites in other browsers.
3. Uploader uploads an invoice; Approver reviews and submits it; Admin sees the live notification, opens Approvals, previews and approves; Admin marks it as paid.
4. Try to approve as the reviewer (disabled with the reason), reject without a reason (blocked), @mention someone in a comment, edit Settings, check Vendors and the Audit log.
5. Automated: `cd server && pytest && ruff check . && mypy app`; `cd client && npx vitest run && npx tsc -b && npx oxlint && npx playwright test`.
