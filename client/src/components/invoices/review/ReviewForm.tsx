import { Calculator, CheckCircle2, Crosshair, Download, Loader2, ShieldCheck } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useForm, type UseFormReturn } from 'react-hook-form'
import { Link, useBlocker } from 'react-router-dom'
import { toast } from 'sonner'
import { FallbackHint, InvoiceStatusBadge, SourceChip } from '@/components/invoices/status'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { downloadOriginal, errorText } from '@/lib/documents'
import { formatDate } from '@/lib/format'
import { FIELD_LABEL, useInvoiceActions, type InvoiceDetail } from '@/lib/invoices'
import { DATE_FIELDS, formatMoney, formatRupees, fromInvoice, grandTotal, isEmptyPatch, levelOf, MONEY_FIELDS, recalc as recalcValues, toPatch, type FieldName, type FormValues } from '@/lib/review'
import { cn } from '@/lib/utils'
import { useAuth } from '@/providers/auth'
import { ConfidenceTag } from './ConfidenceTag'
import { DocumentPane } from './DocumentPane'
import { IssuesPanel } from './IssuesPanel'
import { Comments } from './Comments'
import { LineItems } from './LineItems'
import { ShortcutsDialog, ShortcutsHint } from './Shortcuts'
import { EDITABLE, WorkflowBar } from './WorkflowBar'

type Spec = { name: FieldName; required?: boolean; wide?: boolean; mono?: boolean }
const SECTIONS: { title: string; fields: Spec[] }[] = [
  { title: 'Invoice', fields: [{ name: 'invoice_number', required: true, mono: true }, { name: 'invoice_date', required: true }, { name: 'due_date' }] },
  { title: 'Vendor', fields: [{ name: 'vendor_name', required: true, wide: true }, { name: 'vendor_gstin', mono: true }, { name: 'vendor_address', wide: true }] },
  { title: 'Buyer', fields: [{ name: 'buyer_name', wide: true }, { name: 'buyer_gstin', mono: true }, { name: 'place_of_supply' }] },
  { title: 'Amounts', fields: [...(['subtotal', 'cgst', 'sgst', 'igst', 'cess', 'discount', 'round_off'] as const).map((name) => ({ name })), { name: 'total' as const, required: true }] },
]
const ORDER: string[] = SECTIONS.flatMap((s) => s.fields.map((f) => f.name))
const isMoney = (n: FieldName) => (MONEY_FIELDS as readonly string[]).includes(n)
const isDate = (n: FieldName) => (DATE_FIELDS as readonly string[]).includes(n)
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))

type FieldProps = { spec: Spec; form: UseFormReturn<FormValues>; inv: InvoiceDetail; value: string; active: boolean; onActive: (n: FieldName) => void; onLocate: (n: FieldName) => void }

function FieldRow({ spec, form, inv, value, active, onActive, onLocate }: FieldProps) {
  const { name } = spec
  const meta = inv.field_meta[name]
  const level = levelOf(meta, value.trim() !== '')
  const issue = inv.issues.find((i) => i.field === name && !i.resolved && i.severity === 'ERROR')
  const id = `f-${name}`
  const money = isMoney(name)
  return (
    <div className={cn('rounded-md p-1.5 transition-colors duration-200', spec.wide && 'sm:col-span-2', active && 'bg-primary/10 ring-1 ring-primary/40')}>
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-sm font-medium">
          {FIELD_LABEL[name]}
          {spec.required && <span className="text-destructive" aria-hidden="true"> *</span>}
          {spec.required && <span className="sr-only"> (required)</span>}
        </label>
        {name === 'total' && (
          <button
            type="button"
            className="inline-flex items-center gap-1 text-xs underline underline-offset-4"
            onClick={() => {
              const t = grandTotal(form.getValues())
              if (t != null) form.setValue('total', formatMoney(t), { shouldDirty: true })
            }}
          >
            <Calculator className="size-3.5" aria-hidden="true" /> Recalculate
          </button>
        )}
      </div>
      <input
        id={id}
        type={isDate(name) ? 'date' : 'text'}
        inputMode={money ? 'decimal' : undefined}
        autoComplete="off"
        spellCheck={false}
        aria-invalid={issue ? true : undefined}
        aria-describedby={`${id}-note`}
        onFocus={() => onActive(name)}
        className={cn(
          'mt-1 h-11 w-full min-w-0 rounded-md border border-input bg-card px-3 text-base hover:border-foreground/40 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 md:text-sm',
          (money || spec.mono || isDate(name)) && 'num',
          money && 'text-right',
          issue && 'border-destructive',
          level === 'low' && !issue && 'border-dashed border-[color:var(--st-pending-fg)]',
        )}
        {...form.register(name, {
          onBlur: (e: { target: { value: string } }) => money && form.setValue(name, formatMoney(e.target.value)),
        })}
      />
      <div id={`${id}-note`} className="mt-1 flex min-h-6 flex-wrap items-center justify-between gap-x-3">
        <ConfidenceTag level={level} percent={meta ? Math.round(meta.confidence * 100) : undefined} />
        {meta?.bbox && (
          <button type="button" onClick={() => onLocate(name)} className="inline-flex h-8 items-center gap-1 rounded-md px-1.5 text-xs underline underline-offset-4 hover:bg-muted">
            <Crosshair className="size-3.5" aria-hidden="true" /> Show on document
          </button>
        )}
      </div>
      {issue && <p className="text-xs font-medium text-destructive">{issue.message}</p>}
      {name === 'due_date' && !value && inv.workflow.suggested_due_date && (
        <button
          type="button"
          className="mt-1 inline-flex min-h-9 items-center gap-1.5 rounded-md border border-dashed px-2.5 text-xs hover:bg-muted"
          onClick={() => form.setValue('due_date', inv.workflow.suggested_due_date ?? '', { shouldDirty: true })}
        >
          <Calculator className="size-3.5" aria-hidden="true" /> Use the vendor’s payment terms: <span className="num font-medium">{formatDate(inv.workflow.suggested_due_date)}</span>
        </button>
      )}
    </div>
  )
}

export function ReviewForm({ inv }: { inv: InvoiceDetail }) {
  const { role } = useAuth()
  const actions = useInvoiceActions(inv.id)
  const form = useForm<FormValues>({ defaultValues: fromInvoice(inv) })
  const baseline = useRef<FormValues>(fromInvoice(inv))
  const failedSig = useRef('')
  const values = form.watch()
  const patch = toPatch(values, baseline.current)
  const sig = JSON.stringify(patch)
  const dirty = !isEmptyPatch(patch)
  const saving = actions.save.isPending
  const [active, setActive] = useState<FieldName | null>(null)
  const [tab, setTab] = useState<'doc' | 'details'>('details')
  const [help, setHelp] = useState(false)
  const [confirmRe, setConfirmRe] = useState(false)
  const [downloading, setDownloading] = useState(false)

  const flush = async (): Promise<boolean> => {
    const sent = JSON.parse(JSON.stringify(form.getValues())) as FormValues
    const p = toPatch(sent, baseline.current)
    if (isEmptyPatch(p)) return true
    try {
      const next = await actions.save.mutateAsync(p)
      if (JSON.stringify(form.getValues()) === JSON.stringify(sent)) {
        const fresh = fromInvoice(next)
        baseline.current = fresh
        form.reset(fresh)
      } else baseline.current = sent // typed more while saving: the next autosave sends the rest
      return true
    } catch (e) {
      failedSig.current = JSON.stringify(p)
      toast.error(errorText(e))
      return false
    }
  }
  const flushRef = useRef(flush)
  flushRef.current = flush

  // Live re-validation: save shortly after the last keystroke; the server answers with fresh issues.
  useEffect(() => {
    if (!dirty || saving || sig === failedSig.current) return
    const t = setTimeout(() => void flushRef.current(), 1100)
    return () => clearTimeout(t)
  }, [dirty, saving, sig])

  const blocker = useBlocker(dirty || saving)
  useEffect(() => {
    if (!dirty && !saving) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, saving])

  const focusField = (name: string) => {
    setTab('details')
    setActive(name as FieldName)
    requestAnimationFrame(() => {
      const el = document.getElementById(name === 'line_items' ? 'line-0-description' : `f-${name}`)
      el?.focus()
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    })
  }
  const locate = (name: FieldName) => {
    setActive(name)
    setTab('doc')
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        void flushRef.current().then((ok) => ok && toast.success('Saved'))
      } else if (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault()
        const at = ORDER.indexOf(active ?? '')
        const next = e.key === 'ArrowDown' ? Math.min(at + 1, ORDER.length - 1) : Math.max(at - 1, 0)
        focusField(ORDER[at === -1 ? 0 : next])
      } else if (e.key === 'Escape' && active && !document.querySelector('[role=dialog]')) setActive(null)
      else if (e.key === '?' && !typing(e.target)) setHelp(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const recalc = (row?: number) => {
    const v = form.getValues()
    const r = recalcValues(v, row)
    r.line_items.forEach((l, i) => l.amount !== v.line_items[i]?.amount && form.setValue(`line_items.${i}.amount`, l.amount, { shouldDirty: true }))
    if (r.subtotal !== v.subtotal) form.setValue('subtotal', r.subtotal, { shouldDirty: true })
    if (r.total !== v.total) form.setValue('total', r.total, { shouldDirty: true })
  }

  const open = inv.issues.filter((i) => !i.resolved)
  const errors = open.filter((i) => i.severity === 'ERROR').length
  const dup = open.find((i) => i.code === 'DUPLICATE_INVOICE' || i.code === 'POSSIBLE_DUPLICATE')
  const uploader = role === 'UPLOADER'
  const locked = !EDITABLE.includes(inv.status)
  const reason = uploader
    ? 'Only an approver or admin can mark an invoice as reviewed.'
    : errors > 0
      ? `Fix ${errors} ${errors === 1 ? 'error' : 'errors'} first.`
      : dirty || saving
        ? 'Saving your changes…'
        : null
  const reviewedNow = !!inv.reviewed_at && !dirty
  const title = values.vendor_name || inv.filename
  const saveText = useMemo(() => (saving ? 'Saving…' : dirty ? 'Unsaved changes' : 'All changes saved'), [saving, dirty])

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="break-words text-3xl font-semibold md:text-4xl">{title}</h1>
          <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
            <span className="num">{values.invoice_number || 'No invoice number'}</span>
            <span aria-hidden="true">·</span>
            <span>{inv.filename}</span>
            <span aria-hidden="true">·</span>
            <span className="num">{formatRupees(values.total.replace(/,/g, ''))}</span>
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <InvoiceStatusBadge status={inv.status} />
            <SourceChip source={inv.extraction_source} />
            {inv.reviewed_at && (
              <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <ShieldCheck className="size-3.5" aria-hidden="true" /> Reviewed {formatDate(inv.reviewed_at)}
              </span>
            )}
            <span className="text-xs text-muted-foreground" role="status">
              {saveText}
            </span>
          </div>
        </div>
        <div className="flex w-full flex-col items-stretch gap-2 sm:w-auto sm:items-end">
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setDownloading(true)
                downloadOriginal(inv.document)
                  .catch((e: unknown) => toast.error(errorText(e)))
                  .finally(() => setDownloading(false))
              }}
              disabled={downloading}
            >
              {downloading ? <Loader2 className="animate-spin" /> : <Download />} Download original
            </Button>
            {!locked && (
              <Button type="button" variant="outline" disabled={actions.reExtract.isPending} onClick={() => setConfirmRe(true)}>
                {actions.reExtract.isPending ? <Loader2 className="animate-spin" /> : null} Re-extract
              </Button>
            )}
            {!locked && (
            <Button
              type="button"
              disabled={!!reason || reviewedNow || actions.reviewed.isPending}
              aria-describedby="reviewed-reason"
              onClick={async () => {
                if (!(await flush())) return
                actions.reviewed.mutate(undefined, { onSuccess: () => toast.success('Marked as reviewed'), onError: (e) => toast.error(errorText(e)) })
              }}
            >
              {actions.reviewed.isPending ? <Loader2 className="animate-spin" /> : <CheckCircle2 />} {reviewedNow ? 'Reviewed' : 'Mark as reviewed'}
            </Button>
            )}
          </div>
          {!locked && (
            <p id="reviewed-reason" className="text-xs text-muted-foreground sm:text-right">
              {reviewedNow ? 'Edit any field to review it again.' : (reason ?? 'Everything checks out. Ready when you are.')}
            </p>
          )}
        </div>
      </div>

      {inv.extraction_source === 'RULES' && <FallbackHint reason={inv.fallback_reason} className="mt-5" />}
      {dup && (
        <div role="alert" className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border-2 px-4 py-3 text-sm" style={{ borderColor: dup.severity === 'ERROR' ? 'var(--st-rejected-fg)' : 'var(--st-duplicate-fg)', background: dup.severity === 'ERROR' ? 'var(--st-rejected-bg)' : 'var(--st-duplicate-bg)' }}>
          <strong>{dup.severity === 'ERROR' ? 'Duplicate invoice.' : 'Possible duplicate.'}</strong>
          <span>{dup.message}</span>
          {dup.related_invoice_id && (
            <Link to={`/invoices/${dup.related_invoice_id}`} className="font-semibold underline underline-offset-4">
              Open the other invoice
            </Link>
          )}
        </div>
      )}

      <WorkflowBar inv={inv} flush={flush} />

      <div className="mt-6 flex items-center justify-between gap-3">
        <div role="tablist" aria-label="Review view" className="inline-flex rounded-md border p-1 lg:hidden">
          {(['details', 'doc'] as const).map((t) => (
            <button key={t} role="tab" id={`tab-${t}`} aria-selected={tab === t} aria-controls={`panel-${t}`} type="button" onClick={() => setTab(t)} className={cn('h-10 rounded-sm px-5 text-sm font-medium', tab === t ? 'bg-primary text-primary-foreground' : 'hover:bg-muted')}>
              {t === 'doc' ? 'Document' : 'Details'}
            </button>
          ))}
        </div>
        <div className="hidden lg:block" />
        <ShortcutsHint onOpen={() => setHelp(true)} />
      </div>

      <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] lg:items-start">
        <div id="panel-doc" role="tabpanel" aria-labelledby="tab-doc" className={cn('lg:sticky lg:top-20', tab === 'doc' ? 'block' : 'hidden lg:block')}>
          <DocumentPane inv={inv} active={active} onPick={focusField} />
        </div>
        <div id="panel-details" role="tabpanel" aria-labelledby="tab-details" className={cn('space-y-6', tab === 'details' ? 'block' : 'hidden lg:block')}>
          <IssuesPanel
            issues={inv.issues}
            canResolve={!uploader && !locked}
            validating={saving || dirty}
            onGo={focusField}
            onResolve={(issue, note) => actions.resolve.mutateAsync({ issue, note })}
          />
          <form onSubmit={(e) => { e.preventDefault(); void flush() }} noValidate aria-label="Extracted invoice fields">
            <div className="space-y-6">
            {SECTIONS.map((s) => (
              <fieldset key={s.title} disabled={locked} className="sheet min-w-0 p-4 md:p-5">
                <legend className="px-1 text-lg font-semibold">{s.title}</legend>
                <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
                  {s.fields.map((f) => (
                    <FieldRow key={f.name} spec={f} form={form} inv={inv} value={values[f.name] ?? ''} active={active === f.name} onActive={setActive} onLocate={locate} />
                  ))}
                </div>
              </fieldset>
            ))}
            <fieldset className="sheet min-w-0 p-4 md:p-5">
              <legend className="px-1 text-lg font-semibold">Line items</legend>
              <LineItems locked={locked} form={form} recalc={recalc} hasIssue={open.some((i) => i.field === 'line_items' || i.code === 'LINES_SUBTOTAL')} />
            </fieldset>
            <div className="flex justify-end">
              <Button type="submit" variant="outline" disabled={!dirty || saving || locked}>
                {saving && <Loader2 className="animate-spin" />} Save now
              </Button>
            </div>
            </div>
          </form>
        </div>
      </div>

      <Comments invoiceId={inv.id} />

      <ShortcutsDialog open={help} onOpenChange={setHelp} />
      <Dialog open={confirmRe} onOpenChange={setConfirmRe}>
        <DialogContent>
          <DialogTitle>Extract this invoice again?</DialogTitle>
          <DialogDescription>Fields are read from the document afresh. Any edits you have made to the fields and line items will be replaced.</DialogDescription>
          <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <DialogClose asChild>
              <Button variant="outline">Keep my edits</Button>
            </DialogClose>
            <Button
              disabled={actions.reExtract.isPending}
              onClick={() =>
                actions.reExtract.mutate(undefined, {
                  onSuccess: () => setConfirmRe(false),
                  onError: (e) => {
                    toast.error(errorText(e))
                    setConfirmRe(false)
                  },
                })
              }
            >
              {actions.reExtract.isPending && <Loader2 className="animate-spin" />} Extract again
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={blocker.state === 'blocked'} onOpenChange={(o) => !o && blocker.state === 'blocked' && blocker.reset()}>
        <DialogContent>
          <DialogTitle>Leave with unsaved changes?</DialogTitle>
          <DialogDescription>Some edits haven’t been saved yet. Save them first, or leave and lose them.</DialogDescription>
          <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <Button variant="outline" onClick={() => blocker.state === 'blocked' && blocker.reset()}>
              Stay here
            </Button>
            <Button variant="ghost" onClick={() => blocker.state === 'blocked' && blocker.proceed()}>
              Discard and leave
            </Button>
            <Button
              onClick={async () => {
                if (blocker.state !== 'blocked') return
                if (await flush()) blocker.proceed()
                else blocker.reset()
              }}
            >
              Save and leave
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
