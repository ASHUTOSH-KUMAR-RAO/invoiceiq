import { MotionConfig } from 'framer-motion'
import { ArrowRight, BadgeCheck, Banknote, CheckCircle2, Clock, PauseCircle, ScanSearch, UploadCloud, XCircle } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { DeleteDialog, DocRow, ListSkeleton, useCanDelete } from '@/components/documents/DocumentList'
import { Button } from '@/components/ui/button'
import { RoleBadge } from '@/components/ui/role-badge'
import { errorText, useDocuments, type Doc } from '@/lib/documents'
import { useSummary } from '@/lib/invoices'
import { ROLE_INFO } from '@/lib/types'
import { useAuth } from '@/providers/auth'
import { useLiveConnected } from '@/providers/live'

const greeting = () => {
  const h = new Date().getHours()
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

export default function Dashboard() {
  const { me, role } = useAuth()
  const connected = useLiveConnected()
  const canDelete = useCanDelete()
  const [deleting, setDeleting] = useState<Doc | null>(null)
  const recent = useDocuments(me?.active_organization.id, { status: 'ALL', q: '' }, { limit: 5, poll: !connected })
  const summary = useSummary(me?.active_organization.id, !connected)
  if (!me || !role) return null
  const org = me.active_organization
  const items = recent.data?.pages[0]?.items ?? []
  return (
    <MotionConfig reducedMotion="never">
      <section className="mx-auto max-w-6xl px-5 pb-20 pt-12 md:px-8 md:pt-16">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <h1 className="text-4xl font-semibold md:text-5xl">
              {greeting()}, {me.user.name.split(' ')[0]}
            </h1>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <p className="text-lg text-muted-foreground">{org.name}</p>
              <RoleBadge role={role} />
            </div>
          </div>
          <Button asChild size="lg" className="w-full sm:w-auto">
            <Link to="/invoices">
              <UploadCloud /> Upload invoices
            </Link>
          </Button>
        </div>

        <ul aria-label="Invoices by status" className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {([
            { key: 'NEEDS_REVIEW', label: 'Needs review', hint: 'Fields to check before approval', icon: ScanSearch, token: 'pending' },
            { key: 'READY_FOR_APPROVAL', label: 'Ready for approval', hint: 'Checked and clean', icon: CheckCircle2, token: 'approved' },
            { key: 'PENDING_APPROVAL', label: 'Pending approval', hint: 'Waiting for an approver', icon: Clock, token: 'review' },
            { key: 'APPROVED', label: 'Approved', hint: 'Ready to be paid', icon: BadgeCheck, token: 'approved' },
            { key: 'ON_HOLD', label: 'On hold', hint: 'Paused until released', icon: PauseCircle, token: 'duplicate' },
            { key: 'REJECTED', label: 'Rejected', hint: 'Needs fixing', icon: XCircle, token: 'rejected' },
            { key: 'PAID', label: 'Paid', hint: 'Done', icon: Banknote, token: 'paid' },
          ] as const).map(({ key, label, hint, icon: Icon, token }) => (
            <li key={key}>
            <Link to={`/invoices?status=${key}`} className="sheet group flex items-center gap-4 p-5 transition-shadow hover:shadow-md">
              <span className="grid size-12 shrink-0 place-items-center rounded-full" style={{ background: `var(--st-${token}-bg)`, color: `var(--st-${token}-fg)` }}>
                <Icon className="size-6" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <span className="block text-sm font-medium text-muted-foreground">{label}</span>
                <strong className="num block text-3xl font-semibold">{summary.isError ? '—' : (summary.data?.counts[key] ?? '…')}</strong>
                <span className="block text-xs text-muted-foreground">{hint}</span>
              </div>
              <ArrowRight className="ml-auto size-5 text-muted-foreground transition-transform group-hover:translate-x-1" aria-hidden="true" />
            </Link>
            </li>
          ))}
        </ul>

        <div className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] lg:items-start">
          <div className="sheet overflow-hidden">
            <div className="flex items-center justify-between border-b px-5 py-4">
              <h2 className="text-xl font-semibold">Recent documents</h2>
              <Button asChild variant="link" className="px-0">
                <Link to="/invoices">
                  View all <ArrowRight />
                </Link>
              </Button>
            </div>
            {recent.isPending ? (
              <ListSkeleton rows={3} />
            ) : recent.isError ? (
              <div role="alert" className="p-6 text-center">
                <p className="font-medium">We couldn’t load recent documents.</p>
                <p className="mt-1 text-sm text-muted-foreground">{errorText(recent.error)}</p>
                <Button className="mt-4" variant="outline" onClick={() => void recent.refetch()}>
                  Try again
                </Button>
              </div>
            ) : items.length === 0 ? (
              <div className="px-6 py-12 text-center">
                <p className="font-display text-xl font-semibold">No invoices yet</p>
                <p className="mx-auto mt-1 max-w-xs text-sm text-muted-foreground">Upload your first invoice and it will appear here while it’s being read.</p>
                <Button asChild className="mt-5">
                  <Link to="/invoices">Upload your first invoice</Link>
                </Button>
              </div>
            ) : (
              <ul className="divide-y">
                {items.map((d) => (
                  <DocRow key={d.id} doc={d} canDelete={canDelete(d)} onDelete={setDeleting} />
                ))}
              </ul>
            )}
          </div>

          <div className="sheet p-6">
            <h2 className="text-xl font-semibold">Your role here</h2>
            <p className="mt-2 text-muted-foreground">{ROLE_INFO[role].blurb}</p>
            <Button asChild variant="outline" className="mt-5">
              <Link to="/team">
                See your team <ArrowRight />
              </Link>
            </Button>
          </div>
        </div>
        <DeleteDialog doc={deleting} onClose={() => setDeleting(null)} />
      </section>
    </MotionConfig>
  )
}
