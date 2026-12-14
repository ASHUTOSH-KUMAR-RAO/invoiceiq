import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, get, send } from './api'
import type { InvoiceFilters } from './invoices'

// Money arrives as exact decimal strings; Number() is for display only.
export type Totals = {
  processed: number
  processed_prev: number
  spend: string
  spend_prev: string
  pending_amount: string
  pending_count: number
  overdue_amount: string
  overdue_count: number
  paid_this_month: string
  paid_this_month_count: number
}
export type Cycle = { sample: number; median_hours: number | null; p90_hours: number | null }
export type Overview = {
  date_from: string
  date_to: string
  totals: Totals
  spend_over_time: { month: string; amount: string; count: number }[]
  top_vendors: { vendor_id: string | null; name: string; amount: string; count: number }[]
  funnel: { status: string; count: number; amount: string }[]
  upcoming: { start: string; end: string; approved: string; pending: string; count: number }[]
  approval_cycle: Cycle
  time_to_pay: Cycle
  ai_quality: { extracted: number; auto_extracted_pct: number | null; ai_count: number; rules_count: number; fallback_count: number; most_corrected: { field: string; count: number }[] }
  issues: { code: string; severity: string; count: number }[]
  duplicates: { caught: number; caught_amount: string; saved_amount: string }
}
export type Range = { from: string; to: string }

export const useOverview = (orgId: string | undefined, r: Range) =>
  useQuery({
    queryKey: ['analytics', orgId, r],
    queryFn: () => get<Overview>(`/analytics/overview?date_from=${r.from}&date_to=${r.to}`),
    enabled: !!orgId && !!r.from && !!r.to && r.from <= r.to,
    staleTime: 15_000,
  })

export type GstBucket = { key: string; taxable: string; cgst: string; sgst: string; igst: string; cess: string; count: number }
export type GstReport = {
  month: string
  totals: GstBucket
  vendors: GstBucket[]
  rates: { rate: string; taxable: string; tax: string }[]
  excluded: { invoice_id: string; invoice_number: string | null; vendor_name: string | null; vendor_gstin: string | null; total: string | null; reason: string }[]
}
export const useGst = (orgId: string | undefined, month: string) =>
  useQuery({ queryKey: ['gst', orgId, month], queryFn: () => get<GstReport>(`/analytics/gst?month=${month}`), enabled: !!orgId && /^\d{4}-\d{2}$/.test(month) })

// ── downloads: fetched with the bearer token, then saved from a blob ──
export type ExportKind = 'csv' | 'xlsx' | 'tally'
const EXPORT_PATH: Record<ExportKind, string> = { csv: 'invoices.csv', xlsx: 'invoices.xlsx', tally: 'tally.xml' }

export function filterParams(f: InvoiceFilters): URLSearchParams {
  const p = new URLSearchParams()
  if (f.status !== 'ALL') p.set('status', f.status)
  if (f.q.trim()) p.set('q', f.q.trim())
  if (f.vendor) p.set('vendor_id', f.vendor)
  if (f.from) p.set('date_from', f.from)
  if (f.to) p.set('date_to', f.to)
  if (f.min) p.set('min_amount', f.min)
  if (f.max) p.set('max_amount', f.max)
  if (f.due) p.set('due', f.due)
  return p
}

export async function download(path: string): Promise<{ skipped: number | null }> {
  const res = await api.get<Blob>(path, { responseType: 'blob', timeout: 120_000 })
  const name = /filename="([^"]+)"/.exec(String(res.headers['content-disposition'] ?? ''))?.[1] ?? 'export'
  const url = URL.createObjectURL(res.data)
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
  const skipped = res.headers['x-skipped-count']
  return { skipped: skipped === undefined ? null : Number(skipped) }
}
export const useExport = () => useMutation({ mutationFn: ({ kind, f }: { kind: ExportKind; f: InvoiceFilters }) => download(`/exports/${EXPORT_PATH[kind]}?${filterParams(f)}`) })
export const useGstDownload = () => useMutation({ mutationFn: (month: string) => download(`/exports/gst.xlsx?month=${month}`) })

// ── saved views ──
export type SavedView = { id: string; name: string; filters: Record<string, string>; created_at: string }
export const viewToFilters = (v: SavedView): Partial<InvoiceFilters> => ({
  status: (v.filters.status as InvoiceFilters['status']) ?? 'ALL',
  vendor: v.filters.vendor_id ?? '',
  from: v.filters.date_from ?? '',
  to: v.filters.date_to ?? '',
  min: v.filters.min_amount ?? '',
  max: v.filters.max_amount ?? '',
  q: v.filters.q ?? '',
  due: (v.filters.due as InvoiceFilters['due']) ?? '',
  sort: (v.filters.sort as InvoiceFilters['sort']) ?? 'created',
})
const filtersToView = (f: InvoiceFilters) => {
  const out: Record<string, string> = {}
  const put = (k: string, v: string) => v.trim() && (out[k] = v.trim())
  if (f.status !== 'ALL') out.status = f.status
  put('q', f.q); put('vendor_id', f.vendor); put('date_from', f.from); put('date_to', f.to)
  put('min_amount', f.min); put('max_amount', f.max); put('due', f.due)
  if (f.sort !== 'created') out.sort = f.sort
  return out
}
export const useViews = (orgId: string | undefined) => useQuery({ queryKey: ['views', orgId], queryFn: () => get<SavedView[]>('/views'), enabled: !!orgId })
export function useViewActions() {
  const qc = useQueryClient()
  const refresh = () => void qc.invalidateQueries({ queryKey: ['views'] })
  return {
    save: useMutation({ mutationFn: (v: { name: string; f: InvoiceFilters }) => send<SavedView>('post', '/views', { name: v.name, filters: filtersToView(v.f) }), onSuccess: refresh }),
    remove: useMutation({ mutationFn: (id: string) => send<null>('delete', `/views/${id}`), onSuccess: refresh }),
  }
}

// ── Tally ledger settings ──
export type TallySettings = { company_name: string | null; voucher_type: string; purchase_ledger: string; cgst_ledger: string; sgst_ledger: string; igst_ledger: string; cess_ledger: string; round_off_ledger: string }
export const useTally = () => useQuery({ queryKey: ['tally'], queryFn: () => get<TallySettings>('/settings/tally') })
export function useSaveTally() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: (b: TallySettings) => send<TallySettings>('put', '/settings/tally', b), onSuccess: (d) => qc.setQueryData(['tally'], d) })
}

// ── display helpers ──
const num = (s: string | number) => Number(s)
export const rupees = (s: string | number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(num(s))
/** ₹1.2L / ₹3.4Cr for axes and tight spaces. */
export function compactINR(v: number): string {
  const a = Math.abs(v)
  const t = (n: number) => String(Math.round(n * 10) / 10)
  const s = a >= 1e7 ? `${t(a / 1e7)}Cr` : a >= 1e5 ? `${t(a / 1e5)}L` : a >= 1e3 ? `${t(a / 1e3)}K` : t(a)
  return `${v < 0 ? '-' : ''}₹${s}`
}
export function hoursText(h: number | null): string {
  if (h === null) return '—'
  if (h < 1) return `${Math.max(1, Math.round(h * 60))} min`
  if (h < 48) return `${Math.round(h * 10) / 10} h`
  return `${Math.round((h / 24) * 10) / 10} days`
}
/** % change vs the previous period; null when there is nothing to compare with. */
export const trend = (now: string | number, prev: string | number): number | null => (num(prev) === 0 ? null : ((num(now) - num(prev)) / num(prev)) * 100)

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export const PRESETS = ['this-month', '3-months', '6-months', 'fy', 'custom'] as const
export type Preset = (typeof PRESETS)[number]
export const PRESET_LABEL: Record<Preset, string> = { 'this-month': 'This month', '3-months': 'Last 3 months', '6-months': 'Last 6 months', fy: 'This financial year', custom: 'Custom' }
export function presetRange(p: Exclude<Preset, 'custom'>, now = new Date()): Range {
  const y = now.getFullYear()
  const m = now.getMonth()
  if (p === 'this-month') return { from: iso(new Date(y, m, 1)), to: iso(now) }
  if (p === '3-months') return { from: iso(new Date(y, m - 2, 1)), to: iso(now) }
  if (p === '6-months') return { from: iso(new Date(y, m - 5, 1)), to: iso(now) }
  return { from: iso(new Date(m >= 3 ? y : y - 1, 3, 1)), to: iso(now) } // Indian FY starts 1 April
}
export const lastMonth = (now = new Date()) => `${new Date(now.getFullYear(), now.getMonth() - 1, 1).getFullYear()}-${String(new Date(now.getFullYear(), now.getMonth() - 1, 1).getMonth() + 1).padStart(2, '0')}`
