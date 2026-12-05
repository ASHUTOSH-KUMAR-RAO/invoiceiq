import { motion } from 'framer-motion'
import { CheckCircle2, Clock3, Copy, Loader2, XCircle, type LucideIcon } from 'lucide-react'
import { badgeVariants } from '@/components/ui/badge'
import type { DocStatus } from '@/lib/documents'
import { cn } from '@/lib/utils'

const META: Record<DocStatus | 'DUPLICATE', { label: string; icon: LucideIcon; token: string; spin?: boolean }> = {
  QUEUED: { label: 'Queued', icon: Clock3, token: 'pending' },
  PROCESSING: { label: 'Processing', icon: Loader2, token: 'review', spin: true },
  OCR_DONE: { label: 'Text ready', icon: CheckCircle2, token: 'approved' },
  FAILED: { label: 'Failed', icon: XCircle, token: 'rejected' },
  DUPLICATE: { label: 'Duplicate', icon: Copy, token: 'duplicate' },
}

/** Status chip: icon + label + colour, so colour is never the only signal. */
export function DocStatusBadge({ status, className }: { status: DocStatus | 'DUPLICATE'; className?: string }) {
  const { label, icon: Icon, token, spin } = META[status]
  return (
    <span className={cn(badgeVariants(), 'border-transparent', className)} style={{ background: `var(--st-${token}-bg)`, color: `var(--st-${token}-fg)` }}>
      <Icon aria-hidden="true" className={cn(spin && 'animate-spin')} />
      {label}
    </span>
  )
}

export function ProgressBar({ value, label, active = true, className }: { value: number; label: string; active?: boolean; className?: string }) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value)}
      className={cn('relative h-2 w-full overflow-hidden rounded-full bg-muted', className)}
    >
      <motion.div className="h-full rounded-full bg-primary" initial={false} animate={{ width: `${Math.max(value, 3)}%` }} transition={{ type: 'spring', stiffness: 120, damping: 20 }} />
      {active && value < 100 && <span aria-hidden="true" className="progress-shimmer pointer-events-none absolute inset-0" />}
    </div>
  )
}
