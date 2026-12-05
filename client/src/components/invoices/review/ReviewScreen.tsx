import { Loader2, RotateCcw, XCircle } from 'lucide-react'
import { useRef } from 'react'
import { toast } from 'sonner'
import { ProgressBar } from '@/components/documents/status'
import { Button } from '@/components/ui/button'
import { errorText } from '@/lib/documents'
import { useInvoiceActions, type InvoiceDetail } from '@/lib/invoices'
import { DocumentPane } from './DocumentPane'
import { ReviewForm } from './ReviewForm'

const STAGE_PROGRESS: Record<string, number> = { 'Extracting fields': 45, Validating: 85 }

export function ReviewScreen({ inv }: { inv: InvoiceDetail }) {
  const actions = useInvoiceActions(inv.id)
  // A finished extraction replaces every field, so the form starts fresh (new key) after it.
  const epoch = useRef(0)
  const prev = useRef(inv.status)
  if (prev.current === 'EXTRACTING' && inv.status !== 'EXTRACTING') epoch.current += 1
  prev.current = inv.status

  if (inv.status === 'EXTRACTING') {
    const stage = inv.stage ?? 'Extracting fields'
    return (
      <div className="sheet p-6 md:p-8" role="status" aria-live="polite">
        <h1 className="text-2xl font-semibold">{stage}…</h1>
        <p className="mt-1 text-sm text-muted-foreground">{inv.filename}. This page updates by itself when the fields are ready.</p>
        <ProgressBar className="mt-5" value={STAGE_PROGRESS[stage] ?? 30} label={`${stage} ${inv.filename}`} />
      </div>
    )
  }
  if (inv.status === 'FAILED') {
    return (
      <div className="space-y-6">
        <div role="alert" className="sheet p-6 md:p-8">
          <h1 className="flex items-center gap-2 text-2xl font-semibold">
            <XCircle className="size-6 text-destructive" aria-hidden="true" /> We couldn’t extract the fields
          </h1>
          <p className="mt-2 text-muted-foreground">{inv.error_message ?? 'Something went wrong while reading this invoice.'} The document itself is fine and is shown below.</p>
          <Button className="mt-5" disabled={actions.reExtract.isPending} onClick={() => actions.reExtract.mutate(undefined, { onError: (e) => toast.error(errorText(e)) })}>
            {actions.reExtract.isPending ? <Loader2 className="animate-spin" /> : <RotateCcw />} Try again
          </Button>
        </div>
        <DocumentPane inv={inv} active={null} onPick={() => undefined} />
      </div>
    )
  }
  return <ReviewForm key={`${inv.id}:${epoch.current}`} inv={inv} />
}
