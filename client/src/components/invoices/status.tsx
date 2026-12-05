import { AlarmClock, BadgeCheck, Banknote, CalendarClock, CheckCircle2, Clock, Cpu, Info, Loader2, PauseCircle, ScanSearch, Sparkles, XCircle, type LucideIcon } from 'lucide-react'
import { badgeVariants } from '@/components/ui/badge'
import { fallbackText, STATUS_LABEL, type InvoiceStatus, type InvoiceSummary } from '@/lib/invoices'
import { cn } from '@/lib/utils'

const META: Record<InvoiceStatus, { icon: LucideIcon; token: string; spin?: boolean }> = {
  EXTRACTING: { icon: Loader2, token: 'review', spin: true },
  NEEDS_REVIEW: { icon: ScanSearch, token: 'pending' },
  READY_FOR_APPROVAL: { icon: CheckCircle2, token: 'approved' },
  PENDING_APPROVAL: { icon: Clock, token: 'review' },
  APPROVED: { icon: BadgeCheck, token: 'approved' },
  PAID: { icon: Banknote, token: 'paid' },
  REJECTED: { icon: XCircle, token: 'rejected' },
  ON_HOLD: { icon: PauseCircle, token: 'duplicate' },
  FAILED: { icon: XCircle, token: 'rejected' },
}

/** Icon + label + colour, so colour is never the only signal. */
export function InvoiceStatusBadge({ status, className }: { status: InvoiceStatus; className?: string }) {
  const { icon: Icon, token, spin } = META[status]
  return (
    <span className={cn(badgeVariants(), 'border-transparent', className)} style={{ background: `var(--st-${token}-bg)`, color: `var(--st-${token}-fg)` }}>
      <Icon aria-hidden="true" className={cn(spin && 'animate-spin')} />
      {STATUS_LABEL[status]}
    </span>
  )
}

export function SourceChip({ source, className }: { source: 'AI' | 'RULES' | null; className?: string }) {
  if (!source) return null
  const ai = source === 'AI'
  return (
    <span className={cn(badgeVariants({ variant: 'outline' }), className)}>
      {ai ? <Sparkles aria-hidden="true" /> : <Cpu aria-hidden="true" />}
      {ai ? 'Read by AI' : 'Read by rules'}
    </span>
  )
}

/** Shown wherever fields came from the rule-based fallback. */
export function FallbackHint({ reason, className }: { reason: string | null; className?: string }) {
  return (
    <p role="note" className={cn('flex items-start gap-2 rounded-md border bg-card px-3 py-2.5 text-sm', className)} style={{ borderColor: 'var(--st-pending-fg)' }}>
      <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span>{fallbackText(reason)}</span>
    </p>
  )
}

/** Overdue / due-soon flag. Text and icon carry the meaning; colour only backs it up. */
export function DueChip({ inv, className }: { inv: Pick<InvoiceSummary, 'overdue' | 'due_soon' | 'days_to_due'>; className?: string }) {
  if (!inv.overdue && !inv.due_soon) return null
  const days = inv.days_to_due ?? 0
  const text = inv.overdue ? `Overdue by ${-days} ${days === -1 ? 'day' : 'days'}` : days === 0 ? 'Due today' : `Due in ${days} ${days === 1 ? 'day' : 'days'}`
  const token = inv.overdue ? 'rejected' : 'pending'
  const Icon = inv.overdue ? AlarmClock : CalendarClock
  return (
    <span className={cn(badgeVariants(), 'border-transparent', className)} style={{ background: `var(--st-${token}-bg)`, color: `var(--st-${token}-fg)` }}>
      <Icon aria-hidden="true" />
      {text}
    </span>
  )
}
