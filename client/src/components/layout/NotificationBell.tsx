import { Bell, Check } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useNotificationActions, useNotifications, type AppNotification } from '@/lib/workflow'
import { cn } from '@/lib/utils'
import { useAuth } from '@/providers/auth'

export const ago = (iso: string) => {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000))
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`
}

export function NotificationItem({ n }: { n: AppNotification }) {
  return (
    <span className="flex w-full min-w-0 flex-col items-start gap-0.5 text-left">
      <span className="flex w-full items-start gap-2">
        {!n.read && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" aria-hidden="true" />}
        <span className={cn('min-w-0 flex-1 break-words text-sm', n.read ? 'font-normal' : 'font-semibold')}>
          {!n.read && <span className="sr-only">Unread: </span>}
          {n.title}
        </span>
      </span>
      {n.body && <span className="line-clamp-2 break-words pl-4 text-xs text-muted-foreground">{n.body}</span>}
      <span className="num pl-4 text-xs text-muted-foreground">{ago(n.created_at)}</span>
    </span>
  )
}

export function NotificationBell() {
  const { me } = useAuth()
  const q = useNotifications(me?.active_organization.id, 6)
  const { read, readAll } = useNotificationActions()
  const navigate = useNavigate()
  const unread = q.data?.unread ?? 0
  const open = (n: AppNotification) => {
    if (!n.read) read.mutate(n.id)
    if (n.invoice_id) navigate(`/invoices/${n.invoice_id}`)
  }
  return (
    <Popover>
      <PopoverTrigger className="relative grid size-11 place-items-center rounded-md hover:bg-muted" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}>
        <Bell className="size-5" aria-hidden="true" />
        {unread > 0 && (
          <span aria-hidden="true" className="num absolute right-1 top-1 grid min-w-5 place-items-center rounded-full bg-destructive px-1 text-[0.7rem] font-semibold leading-5 text-white">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(24rem,92vw)] p-0">
        <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
          <p className="font-display text-lg font-semibold">Notifications</p>
          <button type="button" disabled={unread === 0 || readAll.isPending} onClick={() => readAll.mutate()} className="inline-flex h-9 items-center gap-1 rounded-md px-2 text-sm underline underline-offset-4 hover:bg-muted disabled:no-underline disabled:opacity-50">
            <Check className="size-4" aria-hidden="true" /> Mark all read
          </button>
        </div>
        <div className="max-h-[22rem] overflow-y-auto py-1">
          {q.isPending ? (
            <p role="status" className="px-4 py-6 text-center text-sm text-muted-foreground">Loading…</p>
          ) : q.isError ? (
            <p role="alert" className="px-4 py-6 text-center text-sm">We couldn’t load notifications.</p>
          ) : q.data.items.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">You’re all caught up.</p>
          ) : (
            <ul>
              {q.data.items.map((n) => (
                <li key={n.id}>
                  <PopoverClose asChild>
                    <button type="button" onClick={() => open(n)} className="flex min-h-14 w-full cursor-pointer items-start px-4 py-2.5 text-left hover:ring-1 hover:ring-inset hover:ring-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                      <NotificationItem n={n} />
                    </button>
                  </PopoverClose>
                </li>
              ))}
            </ul>
          )}
        </div>
        <PopoverClose asChild>
          <Link to="/notifications" className="flex min-h-11 items-center justify-center border-t text-sm font-medium underline underline-offset-4 hover:bg-muted">View all notifications</Link>
        </PopoverClose>
      </PopoverContent>
    </Popover>
  )
}
