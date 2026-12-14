# Phase 6: analytics dashboard, GST report and exports

Rebuilt after the original local work was lost (it was never pushed). The old `tally_settings` and
`saved_views` tables were used as a design reference only; migration `0006` is fresh on top of `0005`.

## What's new
| Area | Endpoint (all `/api`) | Who |
|---|---|---|
| Dashboard numbers | `GET /analytics/overview?date_from&date_to` | every role |
| GST input tax credit | `GET /analytics/gst?month=YYYY-MM` | ADMIN, APPROVER |
| Exports | `GET /exports/invoices.csv`, `/invoices.xlsx`, `/tally.xml` (same filters as the list), `/gst.xlsx?month=` | ADMIN, APPROVER |
| Saved views | `GET/POST /views`, `DELETE /views/{id}` | every role (own views) |
| Tally ledgers | `GET/PUT /settings/tally` | read: ADMIN, APPROVER; write: ADMIN |

Frontend: redesigned `/dashboard`, new `/reports` (GST), export menu + saved views on `/invoices`, Tally ledgers in `/settings`.
Demo data: `npm run seed:demo`.

## Metric definitions
- An invoice's date is its invoice date, or the day it was uploaded (IST) when it has none.
- **Range-bound:** processed, spend, spend over time, vendors, funnel, cycle times, AI quality, issues, duplicates.
- **Live (ignore the range):** pending approval, overdue, paid this month, upcoming payments, "needs your action".
- **Spend** = APPROVED + PAID. **Processed** = extraction finished (not EXTRACTING / FAILED). Trend compares with the previous period of equal length.
- **Upcoming payments:** the next 30 days in five weekly buckets, APPROVED (ready to pay) and PENDING_APPROVAL (expected) shown separately.
- **Cycle time:** submitted→approved and approved→paid, from the last `submit` / `approve` / `pay` workflow events; median and p90 (`percentile_cont`).
- **AI quality:** `1 − corrected fields / (extracted invoices × 18 header fields)`; "most corrected" counts invoices per field from `FieldCorrection`; "AI fell back" = invoices with a `fallback_reason`.
- **Validation insights:** invoices per issue code (INFO excluded). **Duplicates caught** = invoices flagged `DUPLICATE_INVOICE`/`POSSIBLE_DUPLICATE`; **saved** = those you rejected.
- **GST report:** APPROVED + PAID invoices dated in the month. A missing or invalid vendor GSTIN excludes the invoice from every total and lists it with the reason. Rate-wise: taxable = line amount, tax = amount × rate (invoices without lines go under "No line items" with their stated tax).

## Exports
- CSV streams row by row (UTF-8 with BOM so Excel reads Hindi names). Excel is built with openpyxl write-only mode (temp file, constant memory) and sent in chunks: Summary, Invoices, Line items sheets; frozen header; lakh/crore number format (`12,34,567.89`).
- Any text starting with `= + - @ TAB CR` gets a leading `'` in CSV and Excel (and Excel cells are forced to string type).
- Limit 50,000 invoices per export (422 with a clear message above that). Every export writes an `export.*` audit entry (rows, filters).
- **Tally XML** (Import Data > Vouchers): approved/paid invoices only, one Purchase voucher each: party credit `+total`, purchase ledger = the balancing debit, tax ledgers `-tax`, round-off `-round_off`, so each voucher sums to exactly zero. Vendor ledgers (Sundry Creditors) are included; Tally ignores ones that exist. Invoices without date, vendor or total are skipped and counted in the `X-Skipped-Count` header. Ledger names come from Tally settings (defaults: Purchase, Input CGST/SGST/IGST/Cess, Round Off).

## Cache
Overview results are cached per organization for 30 s. Any committed change to invoices, line items, issues, corrections, events, approvals, documents or vendors (including bulk `UPDATE`s) clears it (`services/analytics/cache.py`, SQLAlchemy session events), and a value computed while a change was committing is never stored.

## Decisions
- Analytics readable by every role; GST report, exports and Tally ledgers for ADMIN/APPROVER; only ADMIN edits Tally ledgers.
- No `scheduled_jobs` table added: it already exists from Phase 5 (overdue check) and nothing here needs a schedule.
- No chart library: small SVG charts in one lazy chunk (`Charts.tsx`), HTML bars elsewhere; every chart has a "View as table".
- Max 20 saved views per user; saved-view filters are validated against the same schema the exports use.
- Demo invoices have no stored PDF: the list, dashboard and reports are full, the review screen has no page image.

## Try it
```powershell
npm run db:up; npm run server:migrate; npm run seed:demo
npm run server:dev        # one terminal
npm run client:dev        # another
```
Sign in at http://localhost:5173/login as `demo-admin@invoiceiq.demo`, `demo-approver@invoiceiq.demo` or `demo-uploader@invoiceiq.demo` (password `DemoPass#2026`).
