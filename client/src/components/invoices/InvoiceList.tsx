import { AnimatePresence, motion } from 'framer-motion'
import { ArrowUpDown, FileSearch, Inbox, Loader2, RotateCcw, Search, SlidersHorizontal } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Thumb } from '@/components/documents/DocumentList'
import { ExportMenu, SavedViews } from '@/components/invoices/ListTools'
import { DueChip, FallbackHint, InvoiceStatusBadge, SourceChip } from '@/components/invoices/status'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { errorText } from '@/lib/documents'
import { formatDate } from '@/lib/format'
import { isFiltered, NO_FILTERS, STATUS_LABEL, useInvoices, useVendors, type InvoiceFilters, type InvoiceStatus, type InvoiceSummary } from '@/lib/invoices'
import { formatRupees } from '@/lib/review'
import { cn } from '@/lib/utils'
import { useAuth } from '@/providers/auth'
import { useLiveConnected } from '@/providers/live'

const STATUSES: (InvoiceStatus | 'ALL')[] = ['ALL', 'NEEDS_REVIEW', 'READY_FOR_APPROVAL', 'PENDING_APPROVAL', 'APPROVED', 'PAID', 'REJECTED', 'ON_HOLD', 'EXTRACTING', 'FAILED']

export function InvoiceRow({ inv }: { inv: InvoiceSummary }) {
  const issues = inv.errors_open + inv.warnings_open
  return (
    <motion.li layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-4 md:px-5">
      <Thumb doc={inv} className="h-14 w-11 md:h-20 md:w-16" />
      <div className="min-w-0 flex-1 basis-40 md:basis-56">
        <Link to={`/invoices/${inv.id}`} className="block truncate font-medium underline-offset-4 hover:underline">
          {inv.vendor_name ?? inv.filename}
        </Link>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
          <span className="num">{inv.invoice_number ?? 'No number'}</span>
          <span aria-hidden="true">·</span>
          <time dateTime={inv.invoice_date ?? undefined} className="num">
            {inv.invoice_date ? formatDate(inv.invoice_date) : 'No date'}
          </time>
          {inv.due_date && inv.status !== 'PAID' && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                due <time dateTime={inv.due_date} className="num">{formatDate(inv.due_date)}</time>
              </span>
            </>
          )}
          {inv.vendor_name && (
            <>
              <span aria-hidden="true">·</span>
              <span className="truncate">{inv.filename}</span>
            </>
          )}
        </p>
        {inv.status === 'EXTRACTING' && <p className="mt-1 text-xs text-muted-foreground" aria-live="polite">{inv.stage ?? 'Extracting fields'}…</p>}
        {inv.status === 'FAILED' && <p className="mt-1 text-sm font-medium text-destructive">{inv.error_message}</p>}
      </div>
      <p className="num basis-full text-base font-semibold md:basis-auto md:w-32 md:text-right">{formatRupees(inv.total)}</p>
      <div className="flex basis-full flex-wrap items-center gap-x-3 gap-y-1.5 md:min-w-40 md:basis-auto md:flex-col md:items-end">
        <InvoiceStatusBadge status={inv.status} />
        <DueChip inv={inv} />
        {inv.status === 'PENDING_APPROVAL' ? (
          <span className="num text-xs text-muted-foreground">{inv.approvals_given} of {inv.approvals_required} approvals</span>
        ) : (
          <span className="num text-xs text-muted-foreground" title="Errors and warnings still open">
            {issues === 0 ? 'No open issues' : `${issues} open ${issues === 1 ? 'issue' : 'issues'}`}
          </span>
        )}
        {inv.extraction_source === 'RULES' && <SourceChip source="RULES" />}
      </div>
    </motion.li>
  )
}

function Skeletons() {
  return (
    <div className="divide-y" role="status" aria-label="Loading invoices">
      {Array.from({ length: 3 }, (_, i) => (
        <div key={i} className="flex items-center gap-4 px-5 py-4">
          <Skeleton className="h-20 w-16" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-5 w-2/3 max-w-xs" />
            <Skeleton className="h-4 w-1/2 max-w-sm" />
          </div>
          <Skeleton className="h-7 w-28" />
        </div>
      ))}
    </div>
  )
}

export function InvoiceList({ initialStatus = 'ALL' }: { initialStatus?: InvoiceStatus | 'ALL' }) {
  const { me, role } = useAuth()
  const orgId = me?.active_organization.id
  const connected = useLiveConnected()
  const [f, setF] = useState<InvoiceFilters>({ ...NO_FILTERS, status: initialStatus })
  const [search, setSearch] = useState('')
  const vendors = useVendors(orgId)
  useEffect(() => {
    const t = setTimeout(() => setF((p) => ({ ...p, q: search })), 300)
    return () => clearTimeout(t)
  }, [search])
  useEffect(() => setF((p) => ({ ...p, status: initialStatus })), [initialStatus])

  const list = useInvoices(orgId, f, { poll: !connected })
  const items = list.data?.pages.flatMap((p) => p.items) ?? []
  const filtered = isFiltered(f)
  const set = <K extends keyof InvoiceFilters>(k: K, v: InvoiceFilters[K]) => setF((p) => ({ ...p, [k]: v }))
  const fallback = items.find((i) => i.extraction_source === 'RULES')

  return (
    <section aria-labelledby="inv-heading">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h2 id="inv-heading" className="text-2xl font-semibold">
          Invoices
        </h2>
        <div className="relative w-full sm:w-80">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <label htmlFor="inv-search" className="sr-only">
            Search invoices by vendor, number, GSTIN or filename
          </label>
          <Input id="inv-search" type="search" placeholder="Vendor, number, GSTIN, file" className="pl-10" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <SavedViews f={f} onApply={(p) => { setF((x) => ({ ...NO_FILTERS, ...x, ...p })); setSearch(p.q ?? '') }} />
        {(role === 'ADMIN' || role === 'APPROVER') && <ExportMenu f={f} />}
      </div>

      <div role="group" aria-label="Filter by status" className="mt-3 flex flex-wrap gap-2">
        {STATUSES.map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={f.status === s}
            onClick={() => set('status', s)}
            className={cn('h-11 rounded-md border px-4 text-sm font-medium transition-colors', f.status === s ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-card/60 hover:bg-muted')}
          >
            {s === 'ALL' ? 'All' : STATUS_LABEL[s]}
          </button>
        ))}
      </div>

      <div role="group" aria-label="Filter by due date" className="mt-2 flex flex-wrap items-center gap-2">
        {([['', 'Any due date'], ['overdue', 'Overdue'], ['soon', 'Due in 7 days']] as const).map(([v, label]) => (
          <button
            key={v}
            type="button"
            aria-pressed={f.due === v}
            onClick={() => set('due', v)}
            className={cn('h-11 rounded-md border px-4 text-sm font-medium transition-colors', f.due === v ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-card/60 hover:bg-muted')}
          >
            {label}
          </button>
        ))}
        <div className="ml-auto flex items-center gap-2">
          <ArrowUpDown className="size-4 text-muted-foreground" aria-hidden="true" />
          <label htmlFor="inv-sort" className="sr-only">Sort invoices</label>
          <Select id="inv-sort" value={f.sort} onChange={(e) => set('sort', e.target.value as InvoiceFilters['sort'])} className="w-52">
            <option value="created">Newest first</option>
            <option value="due">Due date, soonest first</option>
          </Select>
        </div>
      </div>

      <details className="mt-3 rounded-md border bg-card/60 open:pb-4">
        <summary className="flex h-11 items-center gap-2 px-4 text-sm font-medium">
          <SlidersHorizontal className="size-4" aria-hidden="true" /> More filters
        </summary>
        <div className="grid gap-4 px-4 pt-2 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label htmlFor="flt-vendor" className="mb-1 block text-sm font-medium">Vendor</label>
            <Select id="flt-vendor" value={f.vendor} onChange={(e) => set('vendor', e.target.value)}>
              <option value="">All vendors</option>
              {vendors.data?.items.map((v) => (
                <option key={v.id} value={v.id}>{v.name}</option>
              ))}
            </Select>
          </div>
          <div>
            <label htmlFor="flt-from" className="mb-1 block text-sm font-medium">Invoice date from</label>
            <Input id="flt-from" type="date" value={f.from} max={f.to || undefined} onChange={(e) => set('from', e.target.value)} />
          </div>
          <div>
            <label htmlFor="flt-to" className="mb-1 block text-sm font-medium">Invoice date to</label>
            <Input id="flt-to" type="date" value={f.to} min={f.from || undefined} onChange={(e) => set('to', e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="flt-min" className="mb-1 block text-sm font-medium">Min ₹</label>
              <Input id="flt-min" type="number" inputMode="decimal" min={0} className="num" value={f.min} onChange={(e) => set('min', e.target.value)} />
            </div>
            <div>
              <label htmlFor="flt-max" className="mb-1 block text-sm font-medium">Max ₹</label>
              <Input id="flt-max" type="number" inputMode="decimal" min={0} className="num" value={f.max} onChange={(e) => set('max', e.target.value)} />
            </div>
          </div>
        </div>
      </details>

      {fallback && <FallbackHint reason={fallback.fallback_reason} className="mt-4" />}

      <div className="sheet mt-5 overflow-hidden">
        {list.isPending ? (
          <Skeletons />
        ) : list.isError ? (
          <div role="alert" className="p-8 text-center">
            <p className="font-medium">We couldn’t load your invoices.</p>
            <p className="mt-1 text-sm text-muted-foreground">{errorText(list.error)}</p>
            <Button className="mt-4" variant="outline" onClick={() => void list.refetch()}>
              <RotateCcw /> Try again
            </Button>
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-14 text-center">
            <div className="grid size-12 place-items-center rounded-full bg-muted text-muted-foreground">{filtered ? <FileSearch aria-hidden="true" /> : <Inbox aria-hidden="true" />}</div>
            <p className="font-display text-xl font-semibold">{filtered ? 'No matching invoices' : 'No invoices yet'}</p>
            <p className="max-w-sm text-sm text-muted-foreground">{filtered ? 'Try different filters or a broader search.' : 'Upload an invoice above. Once it is read, its fields show up here for review.'}</p>
            {filtered && (
              <Button variant="outline" className="mt-2" onClick={() => { setF(NO_FILTERS); setSearch('') }}>
                Clear filters
              </Button>
            )}
          </div>
        ) : (
          <ul className="divide-y">
            <AnimatePresence initial={false}>
              {items.map((i) => (
                <InvoiceRow key={i.id} inv={i} />
              ))}
            </AnimatePresence>
          </ul>
        )}
        {list.hasNextPage && (
          <div className="border-t p-4 text-center">
            <Button variant="outline" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
              {list.isFetchingNextPage && <Loader2 className="animate-spin" />} Load more
            </Button>
          </div>
        )}
      </div>
    </section>
  )
}
