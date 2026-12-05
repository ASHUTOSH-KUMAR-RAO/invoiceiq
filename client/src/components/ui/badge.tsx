import { cva, type VariantProps } from 'class-variance-authority'
import {
  BadgeCheck,
  CheckCircle2,
  Clock3,
  Copy,
  ScanSearch,
  XCircle,
  type LucideIcon,
} from 'lucide-react'
import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

export const badgeVariants = cva(
  'inline-flex items-center gap-1.5 rounded-sm border px-2.5 py-1 text-xs font-semibold leading-none whitespace-nowrap [&_svg]:size-3.5 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default: 'border-border bg-muted text-foreground',
        outline: 'border-input text-foreground',
      },
    },
    defaultVariants: { variant: 'default' },
  },
)

export const Badge = ({ className, variant, ...p }: ComponentProps<'span'> & VariantProps<typeof badgeVariants>) => (
  <span className={cn(badgeVariants({ variant }), className)} {...p} />
)

/** Invoice workflow states. Each pairs a distinct icon and label with its colour, so colour is never the only signal. */
export const STATUSES = {
  pending: { label: 'Pending', icon: Clock3, token: 'pending' },
  review: { label: 'Needs review', icon: ScanSearch, token: 'review' },
  approved: { label: 'Approved', icon: CheckCircle2, token: 'approved' },
  rejected: { label: 'Rejected', icon: XCircle, token: 'rejected' },
  paid: { label: 'Paid', icon: BadgeCheck, token: 'paid' },
  duplicate: { label: 'Duplicate', icon: Copy, token: 'duplicate' },
} as const satisfies Record<string, { label: string; icon: LucideIcon; token: string }>

export type InvoiceStatus = keyof typeof STATUSES

export function StatusBadge({ status, className }: { status: InvoiceStatus; className?: string }) {
  const { label, icon: Icon, token } = STATUSES[status]
  return (
    <span
      className={cn(badgeVariants(), 'border-transparent', status === 'approved' && 'border-current/30', className)}
      style={{ background: `var(--st-${token}-bg)`, color: `var(--st-${token}-fg)` }}
    >
      <Icon aria-hidden="true" />
      {label}
    </span>
  )
}
