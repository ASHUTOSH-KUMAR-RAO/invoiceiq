import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { get, send } from './api'
import type { InvoiceSummary } from './invoices'
import type { Role } from './types'

// ───────────── approvals inbox ─────────────
export type BulkResult = { id: string; ok: boolean; status: string | null; error: string | null; code?: string }

export const useInbox = (orgId: string | undefined) =>
  useQuery({ queryKey: ['inbox', orgId], queryFn: () => get<{ items: InvoiceSummary[] }>('/invoices/inbox'), enabled: !!orgId })

export function useBulkApprove() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (v: { ids: string[]; note?: string }) => send<{ results: BulkResult[] }>('post', '/invoices/bulk-approve', v),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['inbox'] })
      void qc.invalidateQueries({ queryKey: ['invoices'] })
      void qc.invalidateQueries({ queryKey: ['invoice-summary'] })
    },
  })
}

// ───────────── comments ─────────────
export type Comment = {
  id: string
  author_id: string | null
  author_name: string
  body: string | null
  mentions: { user_id: string; name: string }[]
  created_at: string
  edited_at: string | null
  deleted: boolean
  can_edit: boolean
  can_delete: boolean
}
export const useComments = (invoiceId: string) =>
  useQuery({ queryKey: ['comments', invoiceId], queryFn: () => get<{ items: Comment[] }>(`/invoices/${invoiceId}/comments`) })

export function useCommentActions(invoiceId: string) {
  const qc = useQueryClient()
  const done = (d: { items: Comment[] }) => qc.setQueryData(['comments', invoiceId], d)
  return {
    add: useMutation({ mutationFn: (v: { body: string; mentions: string[] }) => send<{ items: Comment[] }>('post', `/invoices/${invoiceId}/comments`, v), onSuccess: done }),
    edit: useMutation({ mutationFn: (v: { id: string; body: string; mentions: string[] }) => send<{ items: Comment[] }>('patch', `/invoices/${invoiceId}/comments/${v.id}`, { body: v.body, mentions: v.mentions }), onSuccess: done }),
    remove: useMutation({ mutationFn: (id: string) => send<{ items: Comment[] }>('delete', `/invoices/${invoiceId}/comments/${id}`), onSuccess: done }),
  }
}

/** Members whose "@Name" appears in the text. Longest names first, and a match is used up, so "@Ann Lee" never also tags "Ann". */
export function mentionedIds(body: string, members: { user_id: string; name: string }[]): string[] {
  let text = body.toLowerCase()
  const found: string[] = []
  for (const m of [...members].sort((a, b) => b.name.length - a.name.length)) {
    const hit = new RegExp(`@${m.name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u').exec(text)
    if (!hit) continue
    found.push(m.user_id)
    text = text.slice(0, hit.index) + ' '.repeat(hit[0].length) + text.slice(hit.index + hit[0].length) // used up
  }
  return found
}

// ───────────── notifications ─────────────
export type AppNotification = { id: string; kind: 'ASSIGNED' | 'APPROVED' | 'REJECTED' | 'MENTIONED' | 'PAID' | 'OVERDUE'; title: string; body: string; invoice_id: string | null; read: boolean; created_at: string }
export type NotificationPage = { items: AppNotification[]; unread: number; next_cursor: string | null }

export const useNotifications = (orgId: string | undefined, limit = 8) =>
  useQuery({ queryKey: ['notifications', orgId, limit], queryFn: () => get<NotificationPage>(`/notifications?limit=${limit}`), enabled: !!orgId, refetchInterval: 60_000 })

export const useNotificationFeed = (orgId: string | undefined) =>
  useInfiniteQuery({
    queryKey: ['notifications', orgId, 'feed'],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => get<NotificationPage>(`/notifications?limit=20${pageParam ? `&cursor=${pageParam}` : ''}`),
    getNextPageParam: (l) => l.next_cursor,
    enabled: !!orgId,
  })

export function useNotificationActions() {
  const qc = useQueryClient()
  const refresh = () => qc.invalidateQueries({ queryKey: ['notifications'] })
  return {
    read: useMutation({ mutationFn: (id: string) => send('post', `/notifications/${id}/read`), onSuccess: refresh }),
    readAll: useMutation({ mutationFn: () => send('post', '/notifications/read-all'), onSuccess: refresh }),
  }
}

export type NotificationPrefs = { email_enabled: boolean; email_available: boolean }
export const useNotificationPrefs = () => useQuery({ queryKey: ['notification-prefs'], queryFn: () => get<NotificationPrefs>('/me/notification-settings') })
export function useSetNotificationPrefs() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: (email_enabled: boolean) => send<NotificationPrefs>('patch', '/me/notification-settings', { email_enabled }), onSuccess: (d) => qc.setQueryData(['notification-prefs'], d) })
}

// ───────────── vendors ─────────────
export type VendorStats = {
  id: string
  name: string
  gstin: string | null
  address: string | null
  contact_email: string | null
  payment_terms_days: number | null
  invoice_count: number
  total_spend: string
  last_invoice_date: string | null
  created_at: string
}
export type VendorSort = 'name' | 'spend' | 'recent'
const PAGE = 30
export const useVendorList = (orgId: string | undefined, q: string, sort: VendorSort) =>
  useInfiniteQuery({
    queryKey: ['vendor-list', orgId, q, sort],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => get<{ items: VendorStats[]; total: number }>(`/vendors?limit=${PAGE}&offset=${pageParam}&sort=${sort}${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ''}`),
    getNextPageParam: (last, all) => (all.reduce((n, p) => n + p.items.length, 0) < last.total ? all.length * PAGE : undefined),
    placeholderData: keepPreviousData,
    enabled: !!orgId,
  })
export const useVendor = (id: string | undefined) => useQuery({ queryKey: ['vendor', id], queryFn: () => get<VendorStats>(`/vendors/${id}`), enabled: !!id })

export function useVendorActions(id: string) {
  const qc = useQueryClient()
  const refresh = (v?: VendorStats) => {
    if (v) qc.setQueryData(['vendor', v.id], v)
    void qc.invalidateQueries({ queryKey: ['vendor-list'] })
    void qc.invalidateQueries({ queryKey: ['vendors'] })
    void qc.invalidateQueries({ queryKey: ['invoices'] })
  }
  return {
    update: useMutation({ mutationFn: (body: Record<string, unknown>) => send<VendorStats>('patch', `/vendors/${id}`, body), onSuccess: refresh }),
    merge: useMutation({ mutationFn: (into: string) => send<VendorStats>('post', `/vendors/${id}/merge`, { into }), onSuccess: refresh }),
  }
}

// ───────────── audit log ─────────────
export type AuditEntry = {
  id: string
  created_at: string
  actor_id: string | null
  actor_name: string
  action: string
  entity_type: string
  entity_id: string | null
  entity_label: string | null
  changes: Record<string, { before: unknown; after: unknown }>
  ip: string | null
  user_agent: string | null
}
export type AuditFilters = { entity_type: string; action: string; actor_id: string; date_from: string; date_to: string }
export const NO_AUDIT_FILTERS: AuditFilters = { entity_type: '', action: '', actor_id: '', date_from: '', date_to: '' }

export const useAudit = (orgId: string | undefined, f: AuditFilters) =>
  useInfiniteQuery({
    queryKey: ['audit', orgId, f],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '30' })
      for (const [k, v] of Object.entries(f)) if (v) p.set(k, v)
      if (pageParam) p.set('cursor', pageParam)
      return get<{ items: AuditEntry[]; next_cursor: string | null }>(`/audit-log?${p}`)
    },
    getNextPageParam: (l) => l.next_cursor,
    placeholderData: keepPreviousData,
    enabled: !!orgId,
  })

// ───────────── approval rules ─────────────
export type Tier = { max_amount: string | null; approvals: number; require_admin: boolean }
export type Rules = { tiers: Tier[]; is_default: boolean }
export const useRules = () => useQuery({ queryKey: ['approval-rules'], queryFn: () => get<Rules>('/settings/approval-rules') })
export function useSaveRules() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: (tiers: Tier[]) => send<Rules>('put', '/settings/approval-rules', { tiers }), onSuccess: (d) => qc.setQueryData(['approval-rules'], d) })
}

/** Whether a role may approve at all (the server also applies separation of duties). */
export const canApproveRole = (role: Role | null | undefined) => role === 'ADMIN' || role === 'APPROVER'

export const EVENT_LABEL: Record<string, string> = {
  review: 'Marked as reviewed',
  submit: 'Submitted for approval',
  approve: 'Approved',
  reject: 'Rejected',
  hold: 'Put on hold',
  release: 'Released from hold',
  pay: 'Marked as paid',
  reopen: 'Reopened for review',
}
