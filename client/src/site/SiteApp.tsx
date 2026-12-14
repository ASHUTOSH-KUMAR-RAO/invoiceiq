import { LazyMotion, MotionConfig } from 'framer-motion'
import { lazy, Suspense, useEffect } from 'react'
import { Footer } from '@/components/layout/Footer'
import { ThemeProvider } from '@/providers/theme'
import { DemoNotice } from './Cta'
import Landing from './pages/Landing'
import { SiteNav } from './SiteNav'

// The landing page ships in the entry chunk; the small document pages load only when asked for.
const PAGES: Record<string, ReturnType<typeof lazy>> = {
  '/privacy': lazy(() => import('./pages/Privacy')),
  '/terms': lazy(() => import('./pages/Terms')),
  '/security': lazy(() => import('./pages/Security')),
}
const NotFound = lazy(() => import('./pages/NotFound'))

/** `at` is only given by the build-time prerender; in the browser the address bar decides. */
export function SiteApp({ at }: { at?: string }) {
  const path = (at ?? location.pathname).replace(/\/+$/, '') || '/'
  const Page = PAGES[path]
  const known = path === '/' || Page

  useEffect(() => {
    if (!known) document.title = 'Page not found | InvoiceIQ'
  }, [known])

  return (
    <ThemeProvider>
      {/* Motion keeps playing for reduced-motion users; components shorten it instead. */}
      <MotionConfig reducedMotion="never">
        <LazyMotion features={() => import('./features').then((m) => m.default)} strict>
          <div className="flex min-h-dvh flex-col">
            <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[110] focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground">
              Skip to content
            </a>
            <SiteNav />
            <main id="main" className="flex-1">
              {path === '/' ? (
                <Landing />
              ) : (
                <Suspense fallback={<div className="min-h-[60vh]" />}>{Page ? <Page /> : <NotFound />}</Suspense>
              )}
            </main>
            <Footer />
          </div>
          <DemoNotice />
        </LazyMotion>
      </MotionConfig>
    </ThemeProvider>
  )
}
