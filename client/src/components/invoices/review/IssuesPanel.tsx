import { AnimatePresence, motion } from 'framer-motion'
import { AlertOctagon, AlertTriangle, CheckCircle2, ChevronRight, Info, Loader2, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { errorText } from '@/lib/documents'
import { FIELD_LABEL, type Issue, type Severity } from '@/lib/invoices'
import type { FieldName } from '@/lib/review'

const GROUPS: { sev: Severity; title: string; icon: LucideIcon; token: string }[] = [
  { sev: 'ERROR', title: 'Errors', icon: AlertOctagon, token: 'rejected' },
  { sev: 'WARNING', title: 'Warnings', icon: AlertTriangle, token: 'pending' },
  { sev: 'INFO', title: 'Notes', icon: Info, token: 'review' },
]

type Props = {
  issues: Issue[]
  canResolve: boolean
  validating: boolean
  onGo: (field: string) => void
  onResolve: (issue: string, note: string) => Promise<unknown>
}

export function IssuesPanel({ issues, canResolve, validating, onGo, onResolve }: Props) {
  const open = issues.filter((i) => !i.resolved)
  const resolved = issues.filter((i) => i.resolved)
  const [resolving, setResolving] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (id: string) => {
    setBusy(true)
    try {
      await onResolve(id, note.trim())
      setResolving(null)
      setNote('')
      toast.success('Warning resolved')
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-labelledby="issues-h" className="sheet overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
        <h2 id="issues-h" className="text-lg font-semibold">
          Validation
        </h2>
        <span className="flex items-center gap-2 text-xs text-muted-foreground" aria-live="polite">
          {validating ? (
            <>
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> Checking…
            </>
          ) : open.length === 0 ? (
            <>
              <CheckCircle2 className="size-3.5" aria-hidden="true" /> All checks pass
            </>
          ) : (
            <span className="num">{open.length} open</span>
          )}
        </span>
      </div>
      {open.length === 0 && resolved.length === 0 ? (
        <p className="px-4 py-5 text-sm text-muted-foreground">GSTIN, tax split, totals, dates and duplicates all check out.</p>
      ) : (
        <div className="divide-y">
          {GROUPS.map(({ sev, title, icon: Icon, token }) => {
            const rows = open.filter((i) => i.severity === sev)
            if (!rows.length) return null
            return (
              <div key={sev} className="px-4 py-3">
                <h3 className="flex items-center gap-2 text-sm font-semibold" style={{ color: `var(--st-${token}-fg)` }}>
                  <Icon className="size-4" aria-hidden="true" /> {title} <span className="num">({rows.length})</span>
                </h3>
                <ul className="mt-2 space-y-3">
                  <AnimatePresence initial={false}>
                    {rows.map((i) => (
                      <motion.li key={i.id} layout initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} className="text-sm">
                        <p>{i.message}</p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2">
                          {i.field && (
                            <Button type="button" variant="outline" size="sm" onClick={() => onGo(i.field as string)}>
                              Go to {i.field === 'line_items' ? 'line items' : (FIELD_LABEL[i.field as FieldName] ?? i.field)} <ChevronRight />
                            </Button>
                          )}
                          {i.related_invoice_id && (
                            <Button asChild variant="link" size="sm">
                              <Link to={`/invoices/${i.related_invoice_id}`}>Open the other invoice</Link>
                            </Button>
                          )}
                          {sev === 'WARNING' && canResolve && resolving !== i.id && (
                            <Button type="button" variant="ghost" size="sm" onClick={() => { setResolving(i.id); setNote('') }}>
                              Resolve…
                            </Button>
                          )}
                        </div>
                        {resolving === i.id && (
                          <div className="mt-2 space-y-2">
                            <label htmlFor={`note-${i.id}`} className="text-xs font-medium">
                              Why is this fine? (saved with the invoice)
                            </label>
                            <textarea
                              id={`note-${i.id}`}
                              rows={2}
                              maxLength={500}
                              value={note}
                              onChange={(e) => setNote(e.target.value)}
                              className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                            />
                            <div className="flex gap-2">
                              <Button type="button" size="sm" disabled={note.trim().length < 3 || busy} onClick={() => void submit(i.id)}>
                                {busy && <Loader2 className="animate-spin" />} Resolve warning
                              </Button>
                              <Button type="button" size="sm" variant="ghost" onClick={() => setResolving(null)}>
                                Cancel
                              </Button>
                            </div>
                          </div>
                        )}
                      </motion.li>
                    ))}
                  </AnimatePresence>
                </ul>
              </div>
            )
          })}
          {resolved.length > 0 && (
            <details className="px-4 py-3 text-sm">
              <summary className="font-medium">
                Resolved <span className="num">({resolved.length})</span>
              </summary>
              <ul className="mt-2 space-y-2 text-muted-foreground">
                {resolved.map((i) => (
                  <li key={i.id}>
                    {i.message} <span className="block text-xs">Note: {i.resolution_note}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </section>
  )
}
