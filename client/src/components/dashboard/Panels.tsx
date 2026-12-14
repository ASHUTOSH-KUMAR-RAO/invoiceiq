import { animate } from 'framer-motion'
import { AlertTriangle, ArrowDownRight, ArrowRight, ArrowUpRight, Banknote, CalendarClock, CircleDollarSign, Clock, FileStack, Minus, Sparkles, type LucideIcon } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { InvoiceStatusBadge } from '@/components/invoices/status'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { formatDate } from '@/lib/format'
import { FIELD_LABEL, type InvoiceStatus, type InvoiceSummary } from '@/lib/invoices'
import { hoursText, PRESET_LABEL, PRESETS, presetRange, rupees, trend, type Cycle, type Overview, type Preset, type Range } from '@/lib/reports'
import { formatRupees } from '@/lib/review'
import { cn } from '@/lib/utils'

// ── range picker ──
export function RangePicker({ preset, range, onChange }: { preset: Preset; range: Range; onChange: (p: Preset, r: Range) => void }) {
  return (
    <div className="flex flex-wrap items-end gap-2">
      <div role="group" aria-label="Date range" className="flex flex-wrap gap-2">
        {PRESETS.map((p) => (
          <button key={p} type="button" aria-pressed={preset === p} onClick={() => onChange(p, p === 'custom' ? range : presetRange(p))} className={cn('h-11 cursor-pointer rounded-md border px-4 text-sm font-medium transition-colors', preset === p ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-card/60 hover:bg-muted')}>
            {PRESET_LABEL[p]}
          </button>
        ))}
      </div>
      {preset === 'custom' && (
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <label htmlFor="rng-from" className="mb-1 block text-sm font-medium">From</label>
            <Input id="rng-from" type="date" value={range.from} max={range.to || undefined} onChange={(e) => onChange('custom', { ...range, from: e.target.value })} className="w-44" />
          </div>
          <div>
            <label htmlFor="rng-to" className="mb-1 block text-sm font-medium">To</label>
            <Input id="rng-to" type="date" value={range.to} min={range.from || undefined} onChange={(e) => onChange('custom', { ...range, to: e.target.value })} className="w-44" />
          </div>
        </div>
      )}
    </div>
  )
}

// ── KPI cards ──
function useCountUp(target: number) {
  const [v, setV] = useState(0)
  useEffect(() => {
    const c = animate(0, target, { duration: 0.9, ease: 'easeOut', onUpdate: setV })
    return () => c.stop()
  }, [target])
  return v
}

function Trend({ pct }: { pct: number | null }) {
  if (pct === null) return <span className="flex items-center gap-1 text-xs text-muted-foreground"><Minus className="size-3.5" aria-hidden="true" /> No earlier period to compare</span>
  const Icon = pct > 0.05 ? ArrowUpRight : pct < -0.05 ? ArrowDownRight : Minus
  return (
    <span className="flex items-center gap-1 text-xs text-muted-foreground">
      <Icon className="size-3.5" aria-hidden="true" />
      <span className="num">{Math.abs(pct).toFixed(1)}%</span> {pct > 0.05 ? 'more' : pct < -0.05 ? 'less' : 'the same'} than the previous period
    </span>
  )
}

function Kpi({ icon: Icon, label, value, money, note, tone }: { icon: LucideIcon; label: string; value: number; money?: boolean; note: ReactNode; tone?: 'warn' }) {
  const shown = useCountUp(value)
  const fmt = (n: number) => (money ? rupees(n) : Math.round(n).toLocaleString('en-IN'))
  return (
    <li className="sheet flex min-w-0 flex-col gap-2 p-5">
      <span className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
        <Icon className="size-4" aria-hidden="true" style={tone === 'warn' ? { color: 'var(--st-rejected-fg)' } : undefined} /> {label}
      </span>
      <strong className="num block text-2xl font-semibold md:text-3xl">
        <span aria-hidden="true">{fmt(shown)}</span>
        <span className="sr-only">{fmt(value)}</span>
      </strong>
      <div className="mt-auto">{note}</div>
    </li>
  )
}

export function KpiRow({ t }: { t: Overview['totals'] }) {
  return (
    <ul aria-label="Key figures" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
      <Kpi icon={FileStack} label="Invoices processed" value={t.processed} note={<Trend pct={trend(t.processed, t.processed_prev)} />} />
      <Kpi icon={CircleDollarSign} label="Total spend" money value={Number(t.spend)} note={<Trend pct={trend(t.spend, t.spend_prev)} />} />
      <Kpi icon={Clock} label="Pending approval" money value={Number(t.pending_amount)} note={<span className="text-xs text-muted-foreground"><span className="num">{t.pending_count}</span> {t.pending_count === 1 ? 'invoice' : 'invoices'} waiting, as of now</span>} />
      <Kpi icon={AlertTriangle} tone={t.overdue_count ? 'warn' : undefined} label="Overdue" money value={Number(t.overdue_amount)} note={<span className="text-xs text-muted-foreground"><span className="num">{t.overdue_count}</span> past their due date, as of now</span>} />
      <Kpi icon={Banknote} label="Paid this month" money value={Number(t.paid_this_month)} note={<span className="text-xs text-muted-foreground"><span className="num">{t.paid_this_month_count}</span> {t.paid_this_month_count === 1 ? 'payment' : 'payments'} so far</span>} />
    </ul>
  )
}

// ── card shell ──
export function Card({ title, lead, children, className, id }: { title: string; lead?: string; children: ReactNode; className?: string; id: string }) {
  return (
    <section aria-labelledby={id} className={cn('sheet min-w-0 p-5 md:p-6', className)}>
      <h2 id={id} className="text-xl font-semibold">{title}</h2>
      {lead && <p className="mt-1 text-sm text-muted-foreground">{lead}</p>}
      <div className="mt-4">{children}</div>
    </section>
  )
}

export const ChartSkeleton = () => <div role="status" aria-label="Loading chart"><Skeleton className="h-56 w-full" /></div>
export const Empty = ({ children }: { children: ReactNode }) => <p className="py-6 text-center text-sm text-muted-foreground">{children}</p>

// ── top vendors (HTML bars: text stays text) ──
export function Vendors({ rows }: { rows: Overview['top_vendors'] }) {
  const max = Math.max(1, ...rows.map((r) => Number(r.amount)))
  if (!rows.length) return <Empty>No approved or paid invoices in this range.</Empty>
  return (
    <ol className="space-y-3">
      {rows.map((r) => (
        <li key={r.name}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate font-medium">{r.vendor_id ? <Link to={`/vendors/${r.vendor_id}`} className="underline-offset-4 hover:underline">{r.name}</Link> : r.name}</span>
            <span className="num shrink-0">{rupees(r.amount)}</span>
          </div>
          <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
            <div className="h-full rounded-full" style={{ width: `${Math.max(2, (Number(r.amount) / max) * 100)}%`, background: r.vendor_id ? 'var(--primary)' : 'var(--muted-foreground)' }} />
          </div>
          <span className="num text-xs text-muted-foreground">{r.count} {r.count === 1 ? 'invoice' : 'invoices'}</span>
        </li>
      ))}
    </ol>
  )
}

// ── status funnel ──
export function Funnel({ rows }: { rows: Overview['funnel'] }) {
  const max = Math.max(1, ...rows.map((r) => r.count))
  const total = rows.reduce((a, r) => a + r.count, 0)
  if (!total) return <Empty>No invoices in this range.</Empty>
  return (
    <ul className="space-y-2.5">
      {rows.filter((r) => r.count > 0 || ['NEEDS_REVIEW', 'PENDING_APPROVAL', 'APPROVED', 'PAID'].includes(r.status)).map((r) => (
        <li key={r.status}>
          <Link to={`/invoices?status=${r.status}`} className="group grid cursor-pointer grid-cols-[minmax(0,9.5rem)_1fr_auto] items-center gap-3 rounded-md py-1 hover:bg-muted/60 sm:grid-cols-[minmax(0,11rem)_1fr_auto]">
            <InvoiceStatusBadge status={r.status as InvoiceStatus} className="justify-self-start" />
            <span className="h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
              <span className="block h-full rounded-full bg-primary" style={{ width: `${r.count ? Math.max(3, (r.count / max) * 100) : 0}%` }} />
            </span>
            <span className="num text-right text-sm"><strong>{r.count}</strong> <span className="text-muted-foreground">· {rupees(r.amount)}</span></span>
          </Link>
        </li>
      ))}
    </ul>
  )
}

// ── cycle times ──
function Stat({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div>
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="num mt-0.5 text-2xl font-semibold">{value}</dd>
      <dd className="text-xs text-muted-foreground">{hint}</dd>
    </div>
  )
}
export function Cycles({ approval, pay }: { approval: Cycle; pay: Cycle }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-5">
      <Stat label="Submitted → approved, median" value={hoursText(approval.median_hours)} hint={approval.sample ? `${approval.sample} invoices` : 'No approvals yet'} />
      <Stat label="Submitted → approved, slowest 10%" value={hoursText(approval.p90_hours)} hint="90th percentile" />
      <Stat label="Approved → paid, median" value={hoursText(pay.median_hours)} hint={pay.sample ? `${pay.sample} invoices` : 'No payments yet'} />
      <Stat label="Approved → paid, slowest 10%" value={hoursText(pay.p90_hours)} hint="90th percentile" />
    </dl>
  )
}

// ── AI quality ──
export function AiQuality({ q }: { q: Overview['ai_quality'] }) {
  if (!q.extracted) return <Empty>No extracted invoices in this range.</Empty>
  const pct = q.auto_extracted_pct ?? 0
  return (
    <div>
      <p className="flex items-baseline gap-2">
        <Sparkles className="size-5 self-center text-primary" aria-hidden="true" />
        <strong className="num text-3xl font-semibold">{pct.toFixed(1)}%</strong>
        <span className="text-sm text-muted-foreground">of fields needed no correction</span>
      </p>
      <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-muted" role="img" aria-label={`${pct.toFixed(1)} percent of fields extracted without correction`}>
        <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
      </div>
      <dl className="num mt-4 grid grid-cols-3 gap-2 text-sm">
        <div><dt className="text-muted-foreground">Read by AI</dt><dd className="font-semibold">{q.ai_count}</dd></div>
        <div><dt className="text-muted-foreground">Read by rules</dt><dd className="font-semibold">{q.rules_count}</dd></div>
        <div><dt className="text-muted-foreground">AI fell back</dt><dd className="font-semibold">{q.fallback_count}</dd></div>
      </dl>
      {q.most_corrected.length > 0 && (
        <>
          <h3 className="mt-5 text-sm font-semibold">Most corrected fields</h3>
          <ol className="mt-2 space-y-1 text-sm">
            {q.most_corrected.map((f) => (
              <li key={f.field} className="flex justify-between gap-3"><span>{FIELD_LABEL[f.field as keyof typeof FIELD_LABEL] ?? f.field}</span><span className="num text-muted-foreground">{f.count} {f.count === 1 ? 'invoice' : 'invoices'}</span></li>
            ))}
          </ol>
        </>
      )}
    </div>
  )
}

// ── validation insights ──
const CODE_LABEL: Record<string, string> = {
  TOTAL_MISMATCH: 'Total doesn’t add up', LINES_SUBTOTAL: 'Lines don’t match subtotal', GSTIN_FORMAT: 'GSTIN format invalid', GSTIN_CHECKSUM: 'GSTIN checksum wrong', GSTIN_STATE: 'GSTIN state code unknown',
  MISSING_FIELD: 'Required field missing', MISSING_GSTIN: 'Vendor GSTIN missing', TAX_SPLIT_UNEQUAL: 'CGST and SGST differ', TAX_TYPE_MISMATCH: 'Wrong tax type for the states', TAX_RATE_SLAB: 'Unusual tax rate',
  TAX_RATE_MISMATCH: 'Tax doesn’t match rate', LINE_AMOUNT: 'Line amount mismatch', DATE_FUTURE: 'Date in the future', DUE_BEFORE_INVOICE: 'Due before invoice date', LOW_CONFIDENCE: 'Low-confidence reading',
  DUPLICATE_INVOICE: 'Duplicate invoice', POSSIBLE_DUPLICATE: 'Possible duplicate',
}
export function Insights({ issues, dup }: { issues: Overview['issues']; dup: Overview['duplicates'] }) {
  const max = Math.max(1, ...issues.map((i) => i.count))
  return (
    <div>
      <div className="rounded-md border bg-muted/40 p-4">
        <p className="flex items-center gap-2 text-sm font-medium"><CalendarClock className="size-4" aria-hidden="true" /> Duplicates caught</p>
        <p className="mt-1"><strong className="num text-2xl font-semibold">{dup.caught}</strong> <span className="text-sm text-muted-foreground">flagged, worth <span className="num">{rupees(dup.caught_amount)}</span></span></p>
        <p className="text-sm text-muted-foreground"><span className="num font-medium text-foreground">{rupees(dup.saved_amount)}</span> saved: those you rejected.</p>
      </div>
      {issues.length === 0 ? <Empty>No validation issues in this range.</Empty> : (
        <ol className="mt-4 space-y-3">
          {issues.map((i) => (
            <li key={`${i.code}-${i.severity}`}>
              <div className="flex items-baseline justify-between gap-3 text-sm"><span className="min-w-0">{CODE_LABEL[i.code] ?? i.code} <span className="text-xs text-muted-foreground">({i.severity === 'ERROR' ? 'error' : 'warning'})</span></span><span className="num shrink-0">{i.count}</span></div>
              <div className="mt-1 h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true"><div className="h-full rounded-full bg-primary" style={{ width: `${(i.count / max) * 100}%` }} /></div>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

// ── needs your action ──
export function ActionList({ title, items, empty, to }: { title: string; items: InvoiceSummary[]; empty: string; to: string }) {
  return (
    <div className="min-w-0">
      <h3 className="flex items-center justify-between gap-3 text-sm font-semibold">{title} <Link to={to} className="flex items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline">See all <ArrowRight className="size-4" aria-hidden="true" /></Link></h3>
      {items.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">{empty}</p> : (
        <ul className="mt-2 divide-y">
          {items.slice(0, 5).map((i) => (
            <li key={i.id}>
              <Link to={`/invoices/${i.id}`} className="flex min-h-11 cursor-pointer items-center justify-between gap-3 py-2 hover:bg-muted/50">
                <span className="min-w-0"><span className="block truncate text-sm font-medium">{i.vendor_name ?? i.filename}</span><span className="num block truncate text-xs text-muted-foreground">{i.invoice_number ?? 'No number'}{i.due_date ? ` · due ${formatDate(i.due_date)}` : ''}</span></span>
                <span className="num shrink-0 text-sm font-semibold">{formatRupees(i.total)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
