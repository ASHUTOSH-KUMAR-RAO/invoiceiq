import { LayoutDashboard, LoaderCircle, Play, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { dismissDemo, hasSessionHint, startDemo, useDemo } from './demo'

type Size = 'default' | 'lg'

export function DemoButton({ size = 'lg', className }: { size?: Size; className?: string }) {
  const { state } = useDemo()
  const busy = state === 'loading'
  return (
    <Button size={size} className={className} onClick={() => void startDemo()} aria-busy={busy} disabled={busy}>
      {busy ? <LoaderCircle className="animate-spin" /> : <Play />}
      {busy ? 'Opening the demo' : 'Try the demo'}
    </Button>
  )
}

/** "Sign in", or "Open dashboard" when this browser already has a session. Decided after mount so prerendered HTML matches. */
export function SignInButton({ size = 'lg', className }: { size?: Size; className?: string }) {
  const [signedIn, setSignedIn] = useState(false)
  useEffect(() => setSignedIn(hasSessionHint()), [])
  return (
    <Button asChild size={size} variant="outline" className={className}>
      {signedIn ? (
        <a href="/dashboard"><LayoutDashboard /> Open dashboard</a>
      ) : (
        <a href="/login">Sign in</a>
      )}
    </Button>
  )
}

/** Shows why the demo could not start. One place for every demo button on the page. */
export function DemoNotice() {
  const { state, message } = useDemo()
  useEffect(() => {
    if (state !== 'error') return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && dismissDemo()
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [state])
  if (state !== 'error') return null
  return (
    <div role="alert" className="fixed inset-x-4 bottom-4 z-[60] mx-auto flex max-w-md items-start gap-3 rounded-lg border bg-card p-4 shadow-xl">
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold">The demo isn't available</p>
        <p className="mt-1 text-muted-foreground">{message}</p>
        <a href="/register" className="mt-2 inline-block font-medium underline underline-offset-4">Create an account</a>
      </div>
      <button type="button" onClick={dismissDemo} aria-label="Dismiss" className="grid size-9 shrink-0 place-items-center rounded-md hover:bg-muted">
        <X className="size-4" />
      </button>
    </div>
  )
}
