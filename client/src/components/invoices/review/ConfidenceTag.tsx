import { AlertTriangle, CheckCircle2, CircleDashed, Gauge, UserCheck, type LucideIcon } from 'lucide-react'
import type { Level } from '@/lib/review'
import { cn } from '@/lib/utils'

const META: Record<Level, { icon: LucideIcon; label: string; cls: string }> = {
  high: { icon: CheckCircle2, label: 'High confidence', cls: 'text-[color:var(--st-approved-fg)]' },
  medium: { icon: Gauge, label: 'Medium confidence', cls: 'text-muted-foreground' },
  low: { icon: AlertTriangle, label: 'Check this', cls: 'font-semibold text-[color:var(--st-pending-fg)]' },
  confirmed: { icon: UserCheck, label: 'Confirmed by you', cls: 'text-[color:var(--st-approved-fg)]' },
  missing: { icon: CircleDashed, label: 'Not found', cls: 'text-muted-foreground' },
}

/** Icon + words, never colour alone. */
export function ConfidenceTag({ level, percent }: { level: Level; percent?: number }) {
  const { icon: Icon, label, cls } = META[level]
  return (
    <span className={cn('inline-flex items-center gap-1 text-xs', cls)}>
      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
      {label}
      {percent != null && level !== 'confirmed' && level !== 'missing' && <span className="num text-muted-foreground"> {percent}%</span>}
    </span>
  )
}
