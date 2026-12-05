import { AnimatePresence, motion } from 'framer-motion'
import { ArrowRight, CheckCheck, ClipboardCheck, Eye, Loader2, ThumbsUp, XCircle } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { Thumb } from '@/components/documents/DocumentList'
import { DueChip } from '@/components/invoices/status'
import { ActionDialog } from '@/components/invoices/review/WorkflowBar'
import { EmptyBox, ErrorBox, Page, PageHeader } from '@/components/layout/Page'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { errorText } from '@/lib/documents'
import { formatDate } from '@/lib/format'
import { useInvoice, type ActionName, type InvoiceSummary } from '@/lib/invoices'
import { formatRupees } from '@/lib/review'
import { canApproveRole, useBulkApprove, useInbox, type BulkResult } from '@/lib/workflow'
import { useAuth } from '@/providers/auth'

function Preview({ id, onClose }: { id: string | null; onClose: () => void }) {
  const q = useInvoice(id ?? undefined, false)
  const [dlg, setDlg] = useState<ActionName | null>(null)
  const inv = q.data
  const open = (inv?.issues ?? []).filter((i) => !i.resolved)
  return (
    <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
      <SheetContent closeLabel="Close preview" className="w-[min(30rem,94vw)]">
        <div className="border-b px-5 py-4 pr-16">
          <SheetTitle>{inv?.vendor_name ?? 'Invoice preview'}</SheetTitle>
          <SheetDescription className="num mt-1 text-sm text-muted-foreground">{inv ? `${inv.invoice_number ?? 'No number'} · ${formatRupees(inv.total)}` : 'Loading…'}</SheetDescription>
        </div>
        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {q.isPending ? (
            <div role="status" aria-label="Loading preview" className="space-y-3"><Skeleton className="h-40 w-full" /><Skeleton className="h-5 w-2/3" /></div>
          ) : q.isError || !inv ? (
            <ErrorBox title="We couldn’t load this invoice." detail={errorText(q.error)} onRetry={() => void q.refetch()} />
          ) : (
            <>
              <div className="flex gap-4">
                <Thumb doc={inv} className="h-36 w-28 shrink-0" />
                <dl className="min-w-0 flex-1 space-y-1.5 text-sm">
                  {([['Invoice date', inv.invoice_date ? formatDate(inv.invoice_date) : '—'], ['Due', inv.due_date ? formatDate(inv.due_date) : '—'], ['Vendor GSTIN', inv.vendor_gstin ?? '—'], ['Subtotal', formatRupees(inv.subtotal)], ['Tax', formatRupees(String((Number(inv.cgst ?? 0) + Number(inv.sgst ?? 0) + Number(inv.igst ?? 0) + Number(inv.cess ?? 0)).toFixed(2)))]] as const).map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-3"><dt className="text-muted-foreground">{k}</dt><dd className="num break-all text-right font-medium">{v}</dd></div>
                  ))}
                </dl>
              </div>
              <p className="flex flex-wrap items-center gap-2 text-sm">
                <DueChip inv={inv} />
                <span className="num text-muted-foreground">{inv.workflow.approvals.length} of {inv.workflow.approvals_required} approvals{inv.workflow.admin_required ? ' · one must be an admin' : ''}</span>
              </p>
              <section aria-labelledby="pv-issues">
                <h3 id="pv-issues" className="text-sm font-semibold">Validation</h3>
                {open.length === 0 ? (
                  <p className="mt-1 text-sm text-muted-foreground">No open issues.</p>
                ) : (
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">{open.map((i) => <li key={i.id}>{i.message}</li>)}</ul>
                )}
              </section>
              {inv.workflow.timeline.length > 0 && (
                <section aria-labelledby="pv-hist">
                  <h3 id="pv-hist" className="text-sm font-semibold">Latest</h3>
                  <p className="mt-1 text-sm text-muted-foreground">{inv.workflow.timeline[inv.workflow.timeline.length - 1].actor_name}: {inv.workflow.timeline[inv.workflow.timeline.length - 1].note ?? inv.workflow.timeline[inv.workflow.timeline.length - 1].action}</p>
                </section>
              )}
            </>
          )}
        </div>
        {inv && (
          <div className="space-y-3 border-t p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
            {inv.workflow.actions.approve.reason && <p className="text-sm text-muted-foreground">{inv.workflow.actions.approve.reason}</p>}
            <div className="flex flex-wrap gap-2">
              <Button disabled={!inv.workflow.actions.approve.allowed} onClick={() => setDlg('approve')}><ThumbsUp /> Approve</Button>
              <Button variant="outline" disabled={!inv.workflow.actions.reject.allowed} onClick={() => setDlg('reject')}><XCircle /> Reject</Button>
              <Button variant="ghost" asChild><Link to={`/invoices/${inv.id}`}>Open full review <ArrowRight /></Link></Button>
            </div>
            <ActionDialog key={dlg} inv={inv} action={dlg} onClose={() => setDlg(null)} flush={async () => true} />
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}

function Row({ inv, checked, onCheck, onPreview, result }: { inv: InvoiceSummary; checked: boolean; onCheck: (v: boolean) => void; onPreview: () => void; result?: BulkResult }) {
  return (
    <motion.li layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-4 md:px-5">
      <label className="flex size-11 shrink-0 cursor-pointer items-center justify-center">
        <input type="checkbox" checked={checked} onChange={(e) => onCheck(e.target.checked)} className="size-5 cursor-pointer accent-[var(--primary)]" aria-label={`Select ${inv.vendor_name ?? inv.filename}, ${inv.invoice_number ?? 'no number'}`} />
      </label>
      <div className="min-w-0 flex-1 basis-52">
        <Link to={`/invoices/${inv.id}`} className="block truncate font-medium underline-offset-4 hover:underline">{inv.vendor_name ?? inv.filename}</Link>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
          <span className="num">{inv.invoice_number ?? 'No number'}</span>
          <span aria-hidden="true">·</span>
          {inv.due_date ? <span>due <time dateTime={inv.due_date} className="num">{formatDate(inv.due_date)}</time></span> : <span>No due date</span>}
        </p>
        {result && !result.ok && <p role="alert" className="mt-1 text-sm font-medium text-destructive">{result.error}</p>}
      </div>
      <p className="num w-32 text-right text-base font-semibold">{formatRupees(inv.total)}</p>
      <div className="flex min-w-36 flex-col items-end gap-1.5">
        <DueChip inv={inv} />
        <span className="num text-xs text-muted-foreground">{inv.approvals_given} of {inv.approvals_required} approvals</span>
      </div>
      <Button variant="outline" size="sm" onClick={onPreview} aria-label={`Preview ${inv.vendor_name ?? inv.filename}`}><Eye /> Preview</Button>
    </motion.li>
  )
}

export default function Approvals() {
  const { me, role } = useAuth()
  const q = useInbox(me?.active_organization.id)
  const bulk = useBulkApprove()
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [preview, setPreview] = useState<string | null>(null)
  const [results, setResults] = useState<Record<string, BulkResult>>({})
  const items = q.data?.items ?? []
  const ids = items.map((i) => i.id)
  const chosen = ids.filter((i) => picked.has(i))
  const all = ids.length > 0 && chosen.length === ids.length
  const toggle = (id: string, on: boolean) => setPicked((p) => { const n = new Set(p); if (on) n.add(id); else n.delete(id); return n })

  const approve = () =>
    bulk.mutate({ ids: chosen }, {
      onSuccess: ({ results: rs }) => {
        setResults(Object.fromEntries(rs.map((r) => [r.id, r])))
        const ok = rs.filter((r) => r.ok).length
        setPicked(new Set(rs.filter((r) => !r.ok).map((r) => r.id)))
        if (ok === rs.length) toast.success(`Approved ${ok} ${ok === 1 ? 'invoice' : 'invoices'}`)
        else toast.warning(`Approved ${ok} of ${rs.length}. The rest are listed below with the reason.`)
      },
      onError: (e) => toast.error(errorText(e)),
    })

  return (
    <Page>
      <PageHeader title="Approvals" lead="Invoices waiting for you, soonest due first. Each one is checked against your approval rules, even when you approve in bulk." />
      {!canApproveRole(role) ? (
        <div className="sheet mt-8"><EmptyBox icon={<ClipboardCheck />} title="Approvers and admins only">Your role can upload and review invoices. Approvals appear here for people who can approve.</EmptyBox></div>
      ) : (
        <section aria-labelledby="inbox-h" className="mt-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="inbox-h" className="text-2xl font-semibold">Waiting for you <span className="num text-base font-normal text-muted-foreground">({items.length})</span></h2>
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium">
                <input type="checkbox" className="size-5 cursor-pointer accent-[var(--primary)]" checked={all} disabled={ids.length === 0} onChange={(e) => setPicked(e.target.checked ? new Set(ids) : new Set())} /> Select all
              </label>
              <Button disabled={chosen.length === 0 || bulk.isPending} onClick={approve}>
                {bulk.isPending ? <Loader2 className="animate-spin" /> : <CheckCheck />} Approve {chosen.length > 0 ? chosen.length : ''} selected
              </Button>
            </div>
          </div>
          <div className="sheet mt-4 overflow-hidden">
            {q.isPending ? (
              <div className="divide-y" role="status" aria-label="Loading approvals">
                {[0, 1, 2].map((i) => <div key={i} className="flex items-center gap-4 px-5 py-4"><Skeleton className="size-6" /><div className="flex-1 space-y-2"><Skeleton className="h-5 w-1/2" /><Skeleton className="h-4 w-1/3" /></div><Skeleton className="h-7 w-24" /></div>)}
              </div>
            ) : q.isError ? (
              <ErrorBox title="We couldn’t load your approvals." detail={errorText(q.error)} onRetry={() => void q.refetch()} />
            ) : items.length === 0 ? (
              <EmptyBox icon={<ClipboardCheck />} title="Nothing is waiting for you">Invoices submitted for approval show up here. You don’t see ones you uploaded or reviewed yourself.</EmptyBox>
            ) : (
              <ul className="divide-y">
                <AnimatePresence initial={false}>
                  {items.map((i) => <Row key={i.id} inv={i} checked={picked.has(i.id)} onCheck={(v) => toggle(i.id, v)} onPreview={() => setPreview(i.id)} result={results[i.id]} />)}
                </AnimatePresence>
              </ul>
            )}
          </div>
        </section>
      )}
      <Preview id={preview} onClose={() => setPreview(null)} />
    </Page>
  )
}
