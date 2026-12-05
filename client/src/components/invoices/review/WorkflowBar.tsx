import { BadgeCheck, Banknote, Check, Clock, History, Loader2, Lock, PauseCircle, Play, RotateCcw, Send, ThumbsUp, XCircle } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { InvoiceStatusBadge } from '@/components/invoices/status'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { errorText } from '@/lib/documents'
import { useInvoiceActions, type ActionName, type InvoiceDetail, type PaymentMethod } from '@/lib/invoices'
import { formatRupees } from '@/lib/review'
import { EVENT_LABEL } from '@/lib/workflow'
import { cn } from '@/lib/utils'

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10)

/** Fields can only be edited before an invoice is submitted (or after it is rejected). */
export const EDITABLE = ['NEEDS_REVIEW', 'READY_FOR_APPROVAL', 'REJECTED', 'FAILED']

const STEPS = ['Reviewed', 'Approved', 'Paid'] as const
function stepOf(inv: InvoiceDetail): number {
  switch (inv.status) {
    case 'PENDING_APPROVAL':
      return 1
    case 'APPROVED':
      return 2
    case 'PAID':
      return 3
    case 'READY_FOR_APPROVAL':
      return inv.reviewed_at ? 1 : 0
    default:
      return 0
  }
}

const ACTIONS: { name: ActionName; label: string; icon: typeof Send; variant?: 'default' | 'outline' }[] = [
  { name: 'submit', label: 'Submit for approval', icon: Send },
  { name: 'approve', label: 'Approve', icon: ThumbsUp },
  { name: 'pay', label: 'Mark as paid', icon: Banknote },
  { name: 'reject', label: 'Reject', icon: XCircle, variant: 'outline' },
  { name: 'hold', label: 'Hold', icon: PauseCircle, variant: 'outline' },
  { name: 'release', label: 'Release hold', icon: Play },
  { name: 'reopen', label: 'Reopen for review', icon: RotateCcw },
]

type Dlg = ActionName | null

function Field({ id, label, children, hint }: { id: string; label: string; children: ReactNode; hint?: string }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">{label}</label>
      {children}
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

const textarea = 'min-h-24 w-full rounded-md border border-input bg-card px-4 py-3 text-base hover:border-foreground/40 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 md:text-sm'

export function ActionDialog({ inv, action, onClose, flush }: { inv: InvoiceDetail; action: Dlg; onClose: () => void; flush: () => Promise<boolean> }) {
  const actions = useInvoiceActions(inv.id)
  const [text, setText] = useState('')
  const [date, setDate] = useState(today())
  const [method, setMethod] = useState<PaymentMethod>('NEFT')
  const [ref, setRef] = useState('')
  const [err, setErr] = useState<string | null>(null)
  if (!action) return null
  const needsReason = action === 'reject' || action === 'hold'
  const copy: Record<string, { title: string; body: string; cta: string; label?: string }> = {
    submit: { title: 'Submit for approval?', body: 'Approvers are notified. The fields are locked while the invoice waits for approval.', cta: 'Submit', label: 'Note for approvers (optional)' },
    approve: { title: 'Approve this invoice?', body: `${formatRupees(inv.total)} to ${inv.vendor_name ?? 'this vendor'}.`, cta: 'Approve', label: 'Note (optional)' },
    reject: { title: 'Reject this invoice?', body: 'The team is told why. It can be fixed and sent for review again.', cta: 'Reject', label: 'Reason for rejecting' },
    hold: { title: 'Put this invoice on hold?', body: 'Nothing happens to it until someone releases the hold.', cta: 'Put on hold', label: 'Reason for the hold' },
    release: { title: 'Release the hold?', body: 'It goes back to ready for approval and has to be submitted again.', cta: 'Release', label: 'Note (optional)' },
    reopen: { title: 'Reopen for review?', body: 'It returns to “Needs review” so the fields can be fixed.', cta: 'Reopen', label: 'Note (optional)' },
    pay: { title: 'Mark as paid', body: `${formatRupees(inv.total)} to ${inv.vendor_name ?? 'this vendor'}. Record how it was paid.`, cta: 'Mark as paid' },
  }
  const c = copy[action]
  const submit = async () => {
    setErr(null)
    if (needsReason && text.trim().length < 3) return setErr('Give a reason of at least 3 characters.')
    if (action === 'pay' && !ref.trim()) return setErr('Enter the payment reference (UTR, UPI id or cheque number).')
    if (action === 'submit' && !(await flush())) return
    const body: Record<string, unknown> =
      action === 'pay' ? { payment_date: date, method, reference: ref.trim() } : needsReason ? { reason: text.trim() } : text.trim() ? { note: text.trim() } : {}
    actions.workflow.mutate({ action, body }, { onSuccess: () => { toast.success(c.cta === 'Reject' ? 'Invoice rejected' : `${c.cta} done`); onClose() }, onError: (e) => setErr(errorText(e)) })
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogTitle>{c.title}</DialogTitle>
        <DialogDescription>{c.body}</DialogDescription>
        <form className="mt-5 space-y-4" onSubmit={(e) => { e.preventDefault(); void submit() }} noValidate>
          {action === 'pay' ? (
            <>
              <Field id="pay-date" label="Payment date">
                <Input id="pay-date" type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} className="num" required />
              </Field>
              <Field id="pay-method" label="Method">
                <Select id="pay-method" value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
                  {(['NEFT', 'RTGS', 'UPI', 'CHEQUE', 'OTHER'] as const).map((m) => <option key={m} value={m}>{m === 'CHEQUE' ? 'Cheque' : m === 'OTHER' ? 'Other' : m}</option>)}
                </Select>
              </Field>
              <Field id="pay-ref" label="Reference number" hint="UTR for NEFT/RTGS, transaction id for UPI, cheque number for cheques.">
                <Input id="pay-ref" value={ref} maxLength={60} onChange={(e) => setRef(e.target.value)} className="num" autoComplete="off" required />
              </Field>
            </>
          ) : (
            <Field id="wf-note" label={c.label ?? 'Note'}>
              <textarea id="wf-note" className={textarea} value={text} maxLength={500} onChange={(e) => setText(e.target.value)} aria-required={needsReason} aria-invalid={err && needsReason ? true : undefined} />
            </Field>
          )}
          {err && <p role="alert" className="text-sm font-medium text-destructive">{err}</p>}
          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <DialogClose asChild>
              <Button type="button" variant="outline">Cancel</Button>
            </DialogClose>
            <Button type="submit" disabled={actions.workflow.isPending}>
              {actions.workflow.isPending && <Loader2 className="animate-spin" />} {c.cta}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function Timeline({ inv }: { inv: InvoiceDetail }) {
  const events = inv.workflow.timeline
  if (events.length === 0) return <p className="text-sm text-muted-foreground">Nothing has happened yet. Reviews, approvals and payments will be listed here.</p>
  return (
    <ol className="relative space-y-4 border-l pl-5" aria-label="History">
      {[...events].reverse().map((e) => (
        <li key={e.id} className="relative">
          <span className="absolute -left-[1.62rem] top-1 grid size-4 place-items-center rounded-full border bg-card" aria-hidden="true">
            <span className={cn('size-2 rounded-full', e.action === 'reject' ? 'bg-destructive' : 'bg-primary')} />
          </span>
          <p className="text-sm">
            <strong className="font-semibold">{EVENT_LABEL[e.action] ?? e.action}</strong> by {e.actor_name}
          </p>
          <p className="text-xs text-muted-foreground"><time dateTime={e.created_at} className="num">{when(e.created_at)}</time></p>
          {e.note && <p className="mt-1 break-words rounded-md bg-muted px-3 py-2 text-sm">{e.note}</p>}
        </li>
      ))}
    </ol>
  )
}

export function WorkflowBar({ inv, flush }: { inv: InvoiceDetail; flush: () => Promise<boolean> }) {
  const [dlg, setDlg] = useState<Dlg>(null)
  const w = inv.workflow
  const step = stepOf(inv)
  const shown = ACTIONS.filter((a) => w.actions[a.name].allowed || w.actions[a.name].reason)
  const blocked = shown.filter((a) => !w.actions[a.name].allowed)
  const locked = !EDITABLE.includes(inv.status)
  const pending = inv.status === 'PENDING_APPROVAL'
  return (
    <section aria-labelledby="wf-h" className="sheet mt-5 p-4 md:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="wf-h" className="text-lg font-semibold">Approval</h2>
        <InvoiceStatusBadge status={inv.status} />
      </div>

      <ol className="mt-4 grid grid-cols-3 gap-2" aria-label="Progress">
        {STEPS.map((label, i) => {
          const done = step > i
          const current = step === i && !['REJECTED', 'ON_HOLD', 'FAILED'].includes(inv.status)
          return (
            <li key={label} aria-current={current ? 'step' : undefined} className="min-w-0">
              <div className={cn('h-1.5 rounded-full', done ? 'bg-primary' : current ? 'bg-primary/40' : 'bg-border')} aria-hidden="true" />
              <p className={cn('mt-1.5 flex items-center gap-1 text-xs font-medium', done || current ? 'text-foreground' : 'text-muted-foreground')}>
                {done ? <Check className="size-3.5" aria-hidden="true" /> : current ? <Clock className="size-3.5" aria-hidden="true" /> : null}
                {label}
                <span className="sr-only">{done ? ' (done)' : current ? ' (current)' : ' (not yet)'}</span>
              </p>
            </li>
          )
        })}
      </ol>

      {(pending || (w.approvals.length > 0 && inv.status !== 'READY_FOR_APPROVAL')) && (
        <div className="mt-4 rounded-md bg-muted/60 px-4 py-3">
          <p className="flex flex-wrap items-center gap-x-2 text-sm font-medium" aria-live="polite">
            <BadgeCheck className="size-4" aria-hidden="true" />
            <span className="num">{w.approvals.length} of {w.approvals_required}</span> {w.approvals_required === 1 ? 'approval' : 'approvals'}
            {w.admin_required && <span className="font-normal text-muted-foreground">· one must be an admin</span>}
          </p>
          {w.approvals.length > 0 && (
            <ul className="mt-2 space-y-1 text-sm">
              {w.approvals.map((a) => (
                <li key={`${a.user_id}-${a.created_at}`} className="text-muted-foreground">
                  <span className="font-medium text-foreground">{a.name}</span> ({a.role.toLowerCase()}) approved{a.note ? `: “${a.note}”` : ''}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {inv.status === 'PAID' && (
        <p className="mt-4 flex flex-wrap items-center gap-x-2 rounded-md bg-muted/60 px-4 py-3 text-sm">
          <Banknote className="size-4" aria-hidden="true" />
          Paid on <strong className="num">{w.paid_on}</strong> via <strong>{w.payment_method}</strong>, reference <strong className="num">{w.payment_reference}</strong>
        </p>
      )}
      {locked && inv.status !== 'PAID' && (
        <p className="mt-3 flex items-start gap-2 text-sm text-muted-foreground"><Lock className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> The fields are locked while this invoice is {inv.status === 'ON_HOLD' ? 'on hold' : inv.status === 'APPROVED' ? 'approved' : 'waiting for approval'}.</p>
      )}
      {inv.status === 'REJECTED' && <p className="mt-3 text-sm text-muted-foreground">Rejected. Fix the fields and review it again, or reopen it to start over.</p>}

      {shown.length > 0 && (
        <div className="mt-4">
          <div className="flex flex-wrap gap-2">
            {shown.map((a) => {
              const st = w.actions[a.name]
              const Icon = a.icon
              return (
                <Button key={a.name} type="button" variant={a.variant ?? 'default'} disabled={!st.allowed} aria-describedby={st.reason ? `why-${a.name}` : undefined} onClick={() => setDlg(a.name)}>
                  <Icon /> {a.label}
                </Button>
              )
            })}
          </div>
          {blocked.map((a) => (
            <p key={a.name} id={`why-${a.name}`} className="mt-2 text-sm text-muted-foreground"><strong className="font-medium text-foreground">{a.label}:</strong> {w.actions[a.name].reason}</p>
          ))}
        </div>
      )}

      <details className="mt-4 border-t pt-3" open={w.timeline.length > 0 && w.timeline.length <= 4}>
        <summary className="flex h-11 cursor-pointer items-center gap-2 text-sm font-medium">
          <History className="size-4" aria-hidden="true" /> History <span className="num text-muted-foreground">({w.timeline.length})</span>
        </summary>
        <div className="pt-2"><Timeline inv={inv} /></div>
      </details>
      <ActionDialog key={dlg} inv={inv} action={dlg} onClose={() => setDlg(null)} flush={flush} />
    </section>
  )
}
