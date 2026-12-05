import { AnimatePresence, motion } from 'framer-motion'
import { Bell, Check, Loader2, Settings } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { NotificationItem } from '@/components/layout/NotificationBell'
import { EmptyBox, ErrorBox, Page, PageHeader } from '@/components/layout/Page'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { errorText } from '@/lib/documents'
import { useNotificationActions, useNotificationFeed, type AppNotification } from '@/lib/workflow'
import { useAuth } from '@/providers/auth'

export default function Notifications() {
  const { me } = useAuth()
  const q = useNotificationFeed(me?.active_organization.id)
  const { read, readAll } = useNotificationActions()
  const navigate = useNavigate()
  const items = q.data?.pages.flatMap((p) => p.items) ?? []
  const unread = q.data?.pages[0]?.unread ?? 0
  const open = (n: AppNotification) => {
    if (!n.read) read.mutate(n.id)
    if (n.invoice_id) navigate(`/invoices/${n.invoice_id}`)
  }
  return (
    <Page narrow>
      <PageHeader
        title="Notifications"
        lead={unread ? `${unread} unread` : 'Approvals, rejections, mentions, payments and overdue reminders.'}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={unread === 0 || readAll.isPending} onClick={() => readAll.mutate()}><Check /> Mark all read</Button>
            <Button variant="ghost" asChild><Link to="/settings"><Settings /> Email settings</Link></Button>
          </div>
        }
      />
      <div className="sheet mt-8 overflow-hidden">
        {q.isPending ? (
          <div className="divide-y" role="status" aria-label="Loading notifications">{[0, 1, 2, 3].map((i) => <div key={i} className="space-y-2 px-5 py-4"><Skeleton className="h-5 w-2/3" /><Skeleton className="h-4 w-1/2" /></div>)}</div>
        ) : q.isError ? (
          <ErrorBox title="We couldn’t load your notifications." detail={errorText(q.error)} onRetry={() => void q.refetch()} />
        ) : items.length === 0 ? (
          <EmptyBox icon={<Bell />} title="You’re all caught up">When something needs you, it shows up here and in the bell.</EmptyBox>
        ) : (
          <ul className="divide-y">
            <AnimatePresence initial={false}>
              {items.map((n) => (
                <motion.li key={n.id} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
                  <button type="button" onClick={() => open(n)} className="flex min-h-14 w-full cursor-pointer px-4 py-3.5 text-left hover:ring-1 hover:ring-inset hover:ring-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:px-5">
                    <NotificationItem n={n} />
                  </button>
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        )}
        {q.hasNextPage && (
          <div className="border-t p-4 text-center">
            <Button variant="outline" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>{q.isFetchingNextPage && <Loader2 className="animate-spin" />} Load more</Button>
          </div>
        )}
      </div>
    </Page>
  )
}
