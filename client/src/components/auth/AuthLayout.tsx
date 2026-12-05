import { lazy, Suspense, useEffect, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { Logo } from '@/components/layout/Logo'
import { ThemeToggle } from '@/components/layout/ThemeToggle'

// Desktop-only and animation-heavy: loaded on demand so mobile never downloads it.
const LedgerVisual = lazy(() => import('./LedgerVisual').then((m) => ({ default: m.LedgerVisual })))

function useDesktop() {
  const query = '(min-width: 1024px)'
  const [on, setOn] = useState(() => matchMedia(query).matches)
  useEffect(() => {
    const mq = matchMedia(query)
    const h = () => setOn(mq.matches)
    mq.addEventListener('change', h)
    return () => mq.removeEventListener('change', h)
  }, [])
  return on
}

export function AuthLayout() {
  const { pathname } = useLocation()
  const desktop = useDesktop()
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <aside className="hidden flex-col justify-between border-r px-12 py-10 lg:flex xl:px-20">
        <Logo />
        <div className="space-y-8">
          <div className="min-h-[24rem]">
            <Suspense fallback={null}>{desktop && <LedgerVisual />}</Suspense>
          </div>
          <div className="max-w-md">
            <p className="font-display text-3xl font-semibold leading-tight">A ledger that keeps itself.</p>
            <p className="mt-3 text-muted-foreground">Invoices come in, entries get posted, and every approval stays on the record.</p>
          </div>
        </div>
        <span />
      </aside>

      <div className="flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 lg:justify-end lg:px-8">
          <div className="lg:hidden">
            <Logo />
          </div>
          <ThemeToggle />
        </div>
        <main id="main" className="flex flex-1 items-start justify-center px-5 pb-16 pt-6 lg:items-center lg:pt-0">
          <div key={pathname} className="w-full max-w-md animate-in fade-in duration-300">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  )
}
