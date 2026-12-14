import { MotionConfig } from 'framer-motion'
import { ArrowRight, BarChart3, FileText, UploadCloud } from 'lucide-react'
import { lazy, Suspense, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Onboarding } from '@/components/dashboard/Onboarding'
import { ActionList, AiQuality, Card, ChartSkeleton, Cycles, Empty, Funnel, Insights, KpiRow, RangePicker, Vendors } from '@/components/dashboard/Panels'
import { DeleteDialog, DocRow, ListSkeleton, useCanDelete } from '@/components/documents/DocumentList'
import { ErrorBox } from '@/components/layout/Page'
import { Button } from '@/components/ui/button'
import { RoleBadge } from '@/components/ui/role-badge'
import { Skeleton } from '@/components/ui/skeleton'
import { errorText, useDocuments, type Doc } from '@/lib/documents'
import { NO_FILTERS, useInvoices } from '@/lib/invoices'
import { presetRange, useOverview, type Preset, type Range } from '@/lib/reports'
import { canApproveRole, useInbox } from '@/lib/workflow'
import { useAuth } from '@/providers/auth'
import { useLiveConnected } from '@/providers/live'

// The SVG charts are their own chunk: the numbers render first, the charts follow.
const SpendChart = lazy(() => import('@/components/dashboard/Charts').then((m) => ({ default: m.SpendChart })))
const UpcomingChart = lazy(() => import('@/components/dashboard/Charts').then((m) => ({ default: m.UpcomingChart })))

const greeting = () => {
  const h = new Date().getHours()
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

function KpiSkeleton() {
  return (
    <div role="status" aria-label="Loading key figures" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
      {Array.from({ length: 5 }, (_, i) => (
        <Skeleton key={i} className="h-32 w-full" />
      ))}
    </div>
  )
}

function NeedsAction() {
  const { me, role } = useAuth()
  const org = me?.active_organization.id
  const inbox = useInbox(canApproveRole(role) ? org : undefined)
  const overdue = useInvoices(org, { ...NO_FILTERS, due: 'overdue', sort: 'due' }, { limit: 5 })
  const late = overdue.data?.pages[0]?.items ?? []
  return (
    <Card id="action-h" title="Needs your action" lead="What is waiting on you right now, whatever date range is selected.">
      <div className="grid gap-8 md:grid-cols-2">
        {canApproveRole(role) && (
          inbox.isPending ? <Skeleton className="h-24 w-full" /> : inbox.isError ? <ErrorBox title="We couldn’t load your approvals." onRetry={() => void inbox.refetch()} /> : (
            <ActionList title={`My approvals (${inbox.data.items.length})`} items={inbox.data.items} empty="Nothing is waiting for your approval." to="/approvals" />
          )
        )}
        {overdue.isPending ? <Skeleton className="h-24 w-full" /> : overdue.isError ? <ErrorBox title="We couldn’t load overdue invoices." onRetry={() => void overdue.refetch()} /> : (
          <ActionList title="Overdue" items={late} empty="No overdue invoices." to="/invoices?status=APPROVED" />
        )}
      </div>
    </Card>
  )
}

export default function Dashboard() {
  const { me, role } = useAuth()
  const connected = useLiveConnected()
  const canDelete = useCanDelete()
  const [deleting, setDeleting] = useState<Doc | null>(null)
  const [preset, setPreset] = useState<Preset>('3-months')
  const [range, setRange] = useState<Range>(() => presetRange('3-months'))
  const orgId = me?.active_organization.id
  const recent = useDocuments(orgId, { status: 'ALL', q: '' }, { limit: 5, poll: !connected })
  const ov = useOverview(orgId, range)
  const reviewer = role === 'ADMIN' || role === 'APPROVER'
  const items = recent.data?.pages[0]?.items ?? []
  const data = ov.data
  // Truly new: the first page of documents came back empty (not just empty for the selected range).
  const firstRun = recent.isSuccess && items.length === 0 && !recent.hasNextPage
  const nothing = useMemo(() => !!data && data.totals.processed === 0 && data.totals.pending_count === 0 && data.totals.overdue_count === 0, [data])
  if (!me || !role) return null
  const org = me.active_organization
  const invalidRange = !range.from || !range.to || range.from > range.to

  return (
    <MotionConfig reducedMotion="never">
      <section className="mx-auto max-w-6xl px-5 pb-20 pt-12 md:px-8 md:pt-16">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <h1 className="text-4xl font-semibold md:text-5xl">{greeting()}, {me.user.name.split(' ')[0]}</h1>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <p className="text-lg text-muted-foreground">{org.name}</p>
              <RoleBadge role={role} />
            </div>
          </div>
          <div className="flex w-full flex-wrap gap-2 sm:w-auto">
            {reviewer && (
              <Button asChild size="lg" variant="outline" className="flex-1 sm:flex-none">
                <Link to="/reports"><BarChart3 /> GST report</Link>
              </Button>
            )}
            <Button asChild size="lg" className="flex-1 sm:flex-none">
              <Link to="/invoices"><UploadCloud /> Upload invoices</Link>
            </Button>
          </div>
        </div>

        {firstRun && <Onboarding role={role} />}

        <div className="mt-10">
          <RangePicker preset={preset} range={range} onChange={(p, r) => { setPreset(p); setRange(r) }} />
          {invalidRange && <p role="alert" className="mt-2 text-sm font-medium text-destructive">Pick a start date that is on or before the end date.</p>}
        </div>

        <div className="mt-6">
          {invalidRange ? null : ov.isPending ? <KpiSkeleton /> : ov.isError ? (
            <div className="sheet"><ErrorBox title="We couldn’t load the dashboard numbers." detail={errorText(ov.error)} onRetry={() => void ov.refetch()} /></div>
          ) : <KpiRow t={ov.data.totals} />}
        </div>

        {data && nothing && !firstRun && (
          <div className="sheet mt-6 px-6 py-10 text-center">
            <p className="font-display text-xl font-semibold">No numbers yet</p>
            <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">Upload and approve invoices and this page fills in: spend, vendors, cash flow and how well extraction is doing.</p>
            <Button asChild className="mt-5"><Link to="/invoices">Upload your first invoice</Link></Button>
          </div>
        )}

        {!invalidRange && !ov.isError && (
          <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <Card id="spend-h" title="Spend over time" lead="Approved and paid invoices by invoice month.">
              {data ? <Suspense fallback={<ChartSkeleton />}><SpendChart data={data.spend_over_time} /></Suspense> : <ChartSkeleton />}
            </Card>
            <Card id="vendors-h" title="Top vendors" lead="By spend, top 10; the rest are grouped.">
              {data ? <Vendors rows={data.top_vendors} /> : <Skeleton className="h-56 w-full" />}
            </Card>
            <Card id="funnel-h" title="Invoices by status" lead="Select a status to open those invoices.">
              {data ? <Funnel rows={data.funnel} /> : <Skeleton className="h-56 w-full" />}
            </Card>
            <Card id="upcoming-h" title="Payments due in 30 days" lead="Cash-flow planning: unpaid invoices by the week they fall due.">
              {data ? <Suspense fallback={<ChartSkeleton />}><UpcomingChart data={data.upcoming} /></Suspense> : <ChartSkeleton />}
            </Card>
            <Card id="cycle-h" title="Approval cycle time" lead="How long invoices wait, from submission to approval to payment.">
              {data ? <Cycles approval={data.approval_cycle} pay={data.time_to_pay} /> : <Skeleton className="h-40 w-full" />}
            </Card>
            <Card id="ai-h" title="AI quality" lead="How much of what was read needed no human fix.">
              {data ? <AiQuality q={data.ai_quality} /> : <Skeleton className="h-40 w-full" />}
            </Card>
            <Card id="issues-h" title="Validation insights" className="lg:col-span-2" lead="Most common GST and arithmetic issues, and duplicates stopped.">
              {data ? <Insights issues={data.issues} dup={data.duplicates} /> : <Skeleton className="h-40 w-full" />}
            </Card>
          </div>
        )}

        <div className="mt-6"><NeedsAction /></div>

        <div className="sheet mt-6 overflow-hidden">
          <div className="flex items-center justify-between border-b px-5 py-4">
            <h2 className="flex items-center gap-2 text-xl font-semibold"><FileText className="size-5" aria-hidden="true" /> Recent documents</h2>
            <Button asChild variant="link" className="px-0"><Link to="/invoices">View all <ArrowRight /></Link></Button>
          </div>
          {recent.isPending ? <ListSkeleton rows={3} /> : recent.isError ? (
            <ErrorBox title="We couldn’t load recent documents." detail={errorText(recent.error)} onRetry={() => void recent.refetch()} />
          ) : items.length === 0 ? <Empty>No documents yet.</Empty> : (
            <ul className="divide-y">{items.map((d) => <DocRow key={d.id} doc={d} canDelete={canDelete(d)} onDelete={setDeleting} />)}</ul>
          )}
        </div>
        <DeleteDialog doc={deleting} onClose={() => setDeleting(null)} />
      </section>
    </MotionConfig>
  )
}
