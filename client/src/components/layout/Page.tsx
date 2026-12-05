import { MotionConfig } from 'framer-motion'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** Page container. reducedMotion="never": list and progress motion is part of how these screens work. */
export function Page({ children, className, narrow }: { children: ReactNode; className?: string; narrow?: boolean }) {
  return (
    <MotionConfig reducedMotion="never">
      <section className={cn('mx-auto px-5 pb-20 pt-12 md:px-8 md:pt-16', narrow ? 'max-w-3xl' : 'max-w-6xl', className)}>{children}</section>
    </MotionConfig>
  )
}

export function PageHeader({ title, lead, actions }: { title: string; lead?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="break-words text-4xl font-semibold md:text-5xl">{title}</h1>
        {lead && <p className="mt-2 max-w-2xl text-muted-foreground">{lead}</p>}
      </div>
      {actions}
    </div>
  )
}

export function ErrorBox({ title, detail, onRetry }: { title: string; detail?: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="p-8 text-center">
      <p className="font-medium">{title}</p>
      {detail && <p className="mt-1 text-sm text-muted-foreground">{detail}</p>}
      {onRetry && <button type="button" onClick={onRetry} className="mt-4 inline-flex h-11 items-center rounded-md border border-input px-5 text-sm font-medium hover:bg-muted">Try again</button>}
    </div>
  )
}

export function EmptyBox({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-14 text-center">
      <div className="grid size-12 place-items-center rounded-full bg-muted text-muted-foreground" aria-hidden="true">{icon}</div>
      <p className="font-display text-xl font-semibold">{title}</p>
      {children && <div className="max-w-sm text-sm text-muted-foreground">{children}</div>}
    </div>
  )
}
