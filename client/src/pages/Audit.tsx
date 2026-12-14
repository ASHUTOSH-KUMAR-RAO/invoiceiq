import { useQuery } from '@tanstack/react-query'
import { AnimatePresence, motion } from 'framer-motion'
import { Loader2, ScrollText } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { EmptyBox, ErrorBox, Page, PageHeader } from '@/components/layout/Page'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { get } from '@/lib/api'
import { errorText } from '@/lib/documents'
import type { Member } from '@/lib/types'
import { NO_AUDIT_FILTERS, useAudit, type AuditEntry, type AuditFilters } from '@/lib/workflow'
import { useAuth } from '@/providers/auth'

const ACTION: Record<string, string> = {
  'invoice.uploaded': 'uploaded', 'invoice.edited': 'edited', 'invoice.review': 'reviewed', 'invoice.submit': 'submitted for approval', 'invoice.approve': 'approved',
  'invoice.reject': 'rejected', 'invoice.hold': 'put on hold', 'invoice.release': 'released from hold', 'invoice.pay': 'marked as paid', 'invoice.reopen': 'reopened',
  'invoice.re_extracted': 'extracted again', 'invoice.warning_resolved': 'resolved a warning on', 'invoice.deleted': 'deleted',
  'vendor.updated': 'updated vendor', 'vendor.merged': 'merged vendor', 'organization.renamed': 'renamed the workspace', 'member.role_changed': 'changed the role of',
  'member.removed': 'removed', 'member.invited': 'invited', 'member.invitation_revoked': 'revoked an invitation', 'member.joined': 'joined as', 'settings.approval_rules_updated': 'updated the approval rules',
}
const FIELD: Record<string, string> = { invoice_number: 'Invoice number', vendor_name: 'Vendor name', total: 'Total', status: 'Status', invoice_date: 'Invoice date', due_date: 'Due date', role: 'Role', name: 'Name', note: 'Note', tiers: 'Tiers' }
const GROUPS = [['', 'Everything'], ['invoice.', 'Invoices'], ['vendor.', 'Vendors'], ['member.', 'Members'], ['settings.', 'Settings'], ['organization.', 'Workspace']] as const

const show = (v: unknown): string => (v === null || v === undefined || v === '' ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v))
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' })

function Entry({ e }: { e: AuditEntry }) {
  const changes = Object.entries(e.changes)
  const link = e.entity_type === 'invoice' && e.entity_id && e.action !== 'invoice.deleted' ? `/invoices/${e.entity_id}` : e.entity_type === 'vendor' && e.entity_id && e.action === 'vendor.updated' ? `/vendors/${e.entity_id}` : null
  const label = e.entity_label ?? e.entity_type
  return (
    <motion.li layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="relative px-4 py-4 md:px-5">
      <p className="break-words text-sm">
        <strong className="font-semibold">{e.actor_name}</strong> {ACTION[e.action] ?? e.action}{' '}
        {link ? <Link to={link} className="font-medium underline underline-offset-4">{label}</Link> : e.action.startsWith('settings') || e.action === 'organization.renamed' ? null : <span className="font-medium">{label}</span>}
      </p>
      <p className="num mt-0.5 text-xs text-muted-foreground"><time dateTime={e.created_at}>{when(e.created_at)}</time>{e.ip && ` · ${e.ip}`}</p>
      {changes.length > 0 && (
        <div className="mt-2 overflow-x-auto" tabIndex={0} role="region" aria-label={`Changes made by ${e.actor_name}`}>
          <table className="w-full min-w-[26rem] text-left text-sm">
            <thead className="text-xs text-muted-foreground"><tr><th scope="col" className="pb-1 pr-3 font-medium">Field</th><th scope="col" className="pb-1 pr-3 font-medium">Before</th><th scope="col" className="pb-1 font-medium">After</th></tr></thead>
            <tbody>
              {changes.map(([k, c]) => (
                <tr key={k} className="align-top">
                  <th scope="row" className="py-1 pr-3 font-medium">{FIELD[k] ?? k.replace(/_/g, ' ')}</th>
                  <td className="num whitespace-normal break-all py-1 pr-3"><span className="rounded px-1.5 py-0.5" style={{ background: 'var(--st-rejected-bg)', color: 'var(--st-rejected-fg)' }}><span className="sr-only">Before: </span>{show(c.before)}</span></td>
                  <td className="num whitespace-normal break-all py-1"><span className="rounded px-1.5 py-0.5" style={{ background: 'var(--st-approved-bg)', color: 'var(--st-approved-fg)' }}><span className="sr-only">After: </span>{show(c.after)}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {e.user_agent && <p className="mt-2 truncate text-xs text-muted-foreground" title={e.user_agent}>{e.user_agent}</p>}
    </motion.li>
  )
}

export default function Audit() {
  const { me, role } = useAuth()
  const orgId = me?.active_organization.id
  const [f, setF] = useState<AuditFilters>(NO_AUDIT_FILTERS)
  const members = useQuery({ queryKey: ['members', orgId], queryFn: () => get<Member[]>('/orgs/current/members'), enabled: !!orgId && role === 'ADMIN' })
  const q = useAudit(role === 'ADMIN' ? orgId : undefined, f)
  const set = (k: keyof AuditFilters, v: string) => setF((p) => ({ ...p, [k]: v }))
  const items = q.data?.pages.flatMap((p) => p.items) ?? []
  const filtered = JSON.stringify(f) !== JSON.stringify(NO_AUDIT_FILTERS)
  if (role !== 'ADMIN') {
    return <Page narrow><PageHeader title="Audit log" /><div className="sheet mt-8"><EmptyBox icon={<ScrollText />} title="Admins only">The audit log shows every change in the workspace. Ask an admin if you need something from it.</EmptyBox></div></Page>
  }
  return (
    <Page>
      <PageHeader title="Audit log" lead="Every change to invoices, vendors, members and settings: who, what, when and from where. Entries can’t be edited or deleted." />
      <form className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-5" aria-label="Filter the audit log" onSubmit={(e) => e.preventDefault()}>
        <div><label htmlFor="au-type" className="mb-1 block text-sm font-medium">What</label>
          <Select id="au-type" value={f.action} onChange={(e) => set('action', e.target.value)}>{GROUPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></div>
        <div><label htmlFor="au-actor" className="mb-1 block text-sm font-medium">Who</label>
          <Select id="au-actor" value={f.actor_id} onChange={(e) => set('actor_id', e.target.value)}><option value="">Anyone</option>{members.data?.map((m) => <option key={m.user_id} value={m.user_id}>{m.name}</option>)}</Select></div>
        <div><label htmlFor="au-from" className="mb-1 block text-sm font-medium">From</label><Input id="au-from" type="date" className="num" value={f.date_from} max={f.date_to || undefined} onChange={(e) => set('date_from', e.target.value)} /></div>
        <div><label htmlFor="au-to" className="mb-1 block text-sm font-medium">To</label><Input id="au-to" type="date" className="num" value={f.date_to} min={f.date_from || undefined} onChange={(e) => set('date_to', e.target.value)} /></div>
        <div className="flex items-end"><Button type="button" variant="outline" className="w-full" disabled={!filtered} onClick={() => setF(NO_AUDIT_FILTERS)}>Clear filters</Button></div>
      </form>
      <div className="sheet mt-5 overflow-hidden">
        {q.isPending ? (
          <div className="divide-y" role="status" aria-label="Loading audit log">{[0, 1, 2, 3].map((i) => <div key={i} className="space-y-2 px-5 py-4"><Skeleton className="h-5 w-2/3" /><Skeleton className="h-4 w-1/3" /></div>)}</div>
        ) : q.isError ? (
          <ErrorBox title="We couldn’t load the audit log." detail={errorText(q.error)} onRetry={() => void q.refetch()} />
        ) : items.length === 0 ? (
          <EmptyBox icon={<ScrollText />} title={filtered ? 'Nothing matches' : 'Nothing recorded yet'}>{filtered ? 'Try a wider date range or another filter.' : 'Changes appear here as your team works.'}</EmptyBox>
        ) : (
          <ul className="divide-y"><AnimatePresence initial={false}>{items.map((e) => <Entry key={e.id} e={e} />)}</AnimatePresence></ul>
        )}
        {q.hasNextPage && <div className="border-t p-4 text-center"><Button variant="outline" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>{q.isFetchingNextPage && <Loader2 className="animate-spin" />} Load more</Button></div>}
      </div>
    </Page>
  )
}
