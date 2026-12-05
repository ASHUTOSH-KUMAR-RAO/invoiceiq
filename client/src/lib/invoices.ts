import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { get, send } from './api'
import type { Doc } from './documents'
import type { FieldName, Patch } from './review'

export type InvoiceStatus = 'EXTRACTING' | 'NEEDS_REVIEW' | 'READY_FOR_APPROVAL' | 'PENDING_APPROVAL' | 'APPROVED' | 'PAID' | 'REJECTED' | 'ON_HOLD' | 'FAILED'
export type Severity = 'ERROR' | 'WARNING' | 'INFO'
export type FieldMeta = { confidence: number; page: number | null; bbox: [number, number, number, number] | null; source: 'AI' | 'RULES' | 'USER' }

export type InvoiceSummary = {
  id: string
  status: InvoiceStatus
  stage: string | null
  error_message: string | null
  filename: string
  vendor_id: string | null
  vendor_name: string | null
  vendor_gstin: string | null
  invoice_number: string | null
  invoice_date: string | null
  due_date: string | null
  currency: string
  total: string | null
  extraction_source: 'AI' | 'RULES' | null
  fallback_reason: string | null
  errors_open: number
  warnings_open: number
  overdue: boolean
  due_soon: boolean
  days_to_due: number | null
  approvals_required: number
  approvals_given: number
  paid_on: string | null
  has_thumbnail: boolean
  created_at: string
  updated_at: string
}
export type PaymentMethod = 'NEFT' | 'RTGS' | 'UPI' | 'CHEQUE' | 'OTHER'
export type ActionName = 'submit' | 'approve' | 'reject' | 'hold' | 'release' | 'pay' | 'reopen'
export type ActionState = { allowed: boolean; reason: string | null }
export type WorkflowEvent = { id: string; action: string; from_status: string; to_status: string; actor_id: string | null; actor_name: string; note: string | null; created_at: string }
export type Workflow = {
  approvals_required: number
  admin_required: boolean
  approvals: { user_id: string | null; name: string; role: string; note: string | null; created_at: string }[]
  actions: Record<ActionName, ActionState>
  timeline: WorkflowEvent[]
  suggested_due_date: string | null
  paid_on: string | null
  payment_method: PaymentMethod | null
  payment_reference: string | null
}
export type Line = { id: string; position: number; description: string; hsn_sac: string | null; quantity: string | null; unit: string | null; unit_price: string | null; tax_rate: string | null; amount: string | null }
export type Issue = { id: string; code: string; field: string | null; severity: Severity; message: string; related_invoice_id: string | null; resolved: boolean; resolution_note: string | null }
export type InvoiceDetail = InvoiceSummary &
  Record<Exclude<FieldName, 'vendor_name' | 'vendor_gstin' | 'invoice_number' | 'invoice_date' | 'due_date' | 'total'>, string | null> & {
    model: string | null
    prompt_version: string | null
    reviewed_at: string | null
    reviewed_by: string | null
    field_meta: Partial<Record<FieldName, FieldMeta>>
    line_items: Line[]
    issues: Issue[]
    pages: { page_number: number; width: number; height: number }[]
    document: Doc
    workflow: Workflow
  }
export type InvoiceList = { items: InvoiceSummary[]; next_cursor: string | null }
export type Vendor = { id: string; name: string; gstin: string | null }

export const STATUS_LABEL: Record<InvoiceStatus, string> = {
  EXTRACTING: 'Extracting',
  NEEDS_REVIEW: 'Needs review',
  READY_FOR_APPROVAL: 'Ready for approval',
  PENDING_APPROVAL: 'Pending approval',
  APPROVED: 'Approved',
  PAID: 'Paid',
  REJECTED: 'Rejected',
  ON_HOLD: 'On hold',
  FAILED: 'Extraction failed',
}

/** Why the rule-based extractor ran instead of the model. */
export const FALLBACK_COPY: Record<string, string> = {
  no_api_key: 'AI extraction isn’t set up on this server, so fields were read with rules. Check each one carefully.',
  org_rate_limit: 'Your workspace hit its AI limit for this minute, so fields were read with rules. Re-extract in a minute.',
  timeout: 'The AI service timed out, so fields were read with rules. Try Re-extract.',
  invalid_output: 'The AI returned an unusable answer, so fields were read with rules. Try Re-extract.',
  http_429: 'The AI service is busy, so fields were read with rules. Try Re-extract shortly.',
  network_error: 'The AI service couldn’t be reached, so fields were read with rules. Try Re-extract shortly.',
}
export const fallbackText = (reason: string | null) => (reason && FALLBACK_COPY[reason]) || 'The AI service was unavailable, so fields were read with rules. Try Re-extract later.'

export const FIELD_LABEL: Record<FieldName, string> = {
  vendor_name: 'Vendor name', vendor_gstin: 'Vendor GSTIN', vendor_address: 'Vendor address', buyer_name: 'Buyer name', buyer_gstin: 'Buyer GSTIN',
  invoice_number: 'Invoice number', invoice_date: 'Invoice date', due_date: 'Due date', place_of_supply: 'Place of supply',
  subtotal: 'Subtotal', cgst: 'CGST', sgst: 'SGST', igst: 'IGST', cess: 'Cess', discount: 'Discount', round_off: 'Round off', total: 'Total',
}

export type InvoiceFilters = { status: InvoiceStatus | 'ALL'; q: string; vendor: string; from: string; to: string; min: string; max: string; due: '' | 'overdue' | 'soon'; sort: 'created' | 'due' }
export const NO_FILTERS: InvoiceFilters = { status: 'ALL', q: '', vendor: '', from: '', to: '', min: '', max: '', due: '', sort: 'created' }
/** Sorting is a view choice, not a filter: it doesn't make an empty list "no matches". */
export const isFiltered = (f: InvoiceFilters) => Object.entries(f).some(([k, v]) => (k === 'sort' ? false : k === 'status' ? v !== 'ALL' : v.trim() !== ''))

export function useInvoices(orgId: string | undefined, f: InvoiceFilters, opts: { limit?: number; poll?: boolean } = {}) {
  const limit = opts.limit ?? 20
  return useInfiniteQuery({
    queryKey: ['invoices', orgId, f, limit],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: String(limit) })
      if (pageParam) p.set('cursor', pageParam)
      if (f.status !== 'ALL') p.set('status', f.status)
      if (f.q.trim()) p.set('q', f.q.trim())
      if (f.vendor) p.set('vendor_id', f.vendor)
      if (f.from) p.set('date_from', f.from)
      if (f.to) p.set('date_to', f.to)
      if (f.min) p.set('min_amount', f.min)
      if (f.max) p.set('max_amount', f.max)
      if (f.due) p.set('due', f.due)
      if (f.sort !== 'created') p.set('sort', f.sort)
      return get<InvoiceList>(`/invoices?${p}`)
    },
    getNextPageParam: (last) => last.next_cursor,
    placeholderData: keepPreviousData,
    enabled: !!orgId,
    refetchInterval: (q) => (opts.poll && q.state.data?.pages.some((pg) => pg.items.some((i) => i.status === 'EXTRACTING')) ? 4000 : false),
  })
}

export const useSummary = (orgId: string | undefined, poll = false) =>
  useQuery({ queryKey: ['invoice-summary', orgId], queryFn: () => get<{ counts: Record<InvoiceStatus, number> }>('/invoices/summary'), enabled: !!orgId, refetchInterval: poll ? 5000 : false })

export const useVendors = (orgId: string | undefined) =>
  useQuery({ queryKey: ['vendors', orgId], queryFn: () => get<{ items: Vendor[] }>('/invoices/vendors'), enabled: !!orgId, staleTime: 60_000 })

export const useInvoice = (id: string | undefined, poll: boolean) =>
  useQuery({
    queryKey: ['invoice', id],
    queryFn: () => get<InvoiceDetail>(`/invoices/${id}`),
    enabled: !!id,
    refetchInterval: (q) => (poll && q.state.data?.status === 'EXTRACTING' ? 3000 : false),
  })

export function useInvoiceActions(id: string) {
  const qc = useQueryClient()
  const done = (inv: InvoiceDetail) => {
    qc.setQueryData(['invoice', id], inv)
    void qc.invalidateQueries({ queryKey: ['invoices'] })
    void qc.invalidateQueries({ queryKey: ['invoice-summary'] })
  }
  return {
    save: useMutation({ mutationFn: (patch: Patch) => send<InvoiceDetail>('patch', `/invoices/${id}`, patch), onSuccess: done }),
    reviewed: useMutation({ mutationFn: () => send<InvoiceDetail>('post', `/invoices/${id}/mark-reviewed`), onSuccess: done }),
    resolve: useMutation({ mutationFn: (v: { issue: string; note: string }) => send<InvoiceDetail>('post', `/invoices/${id}/issues/${v.issue}/resolve`, { note: v.note }), onSuccess: done }),
    workflow: useMutation({
      mutationFn: (v: { action: ActionName; body?: Record<string, unknown> }) => send<InvoiceDetail>('post', `/invoices/${id}/${v.action}`, v.body ?? {}),
      onSuccess: (inv) => {
        done(inv)
        void qc.invalidateQueries({ queryKey: ['inbox'] })
      },
    }),
    reExtract: useMutation({
      mutationFn: () => send<InvoiceSummary>('post', `/invoices/${id}/re-extract`),
      onSuccess: () => {
        void qc.invalidateQueries({ queryKey: ['invoice', id] })
        void qc.invalidateQueries({ queryKey: ['invoices'] })
      },
    }),
  }
}
