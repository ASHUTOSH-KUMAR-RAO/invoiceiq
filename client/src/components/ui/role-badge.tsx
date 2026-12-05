import { FileUp, ShieldCheck, Stamp, type LucideIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { ROLE_INFO, type Role } from '@/lib/types'

const ICONS: Record<Role, LucideIcon> = { ADMIN: ShieldCheck, APPROVER: Stamp, UPLOADER: FileUp }

/** Neutral styling on purpose: the accent is reserved for Approved/Paid. Icon + label identify the role. */
export function RoleBadge({ role, className }: { role: Role; className?: string }) {
  const Icon = ICONS[role]
  return (
    <Badge variant="outline" className={className}>
      <Icon aria-hidden="true" /> {ROLE_INFO[role].label}
    </Badge>
  )
}
