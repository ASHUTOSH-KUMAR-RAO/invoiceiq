import { useSyncExternalStore } from 'react'

type DemoState = { state: 'idle' | 'loading' | 'error'; message: string }
let current: DemoState = { state: 'idle', message: '' }
const listeners = new Set<() => void>()
const set = (s: DemoState) => {
  current = s
  listeners.forEach((l) => l())
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

export const useDemo = () => useSyncExternalStore(subscribe, () => current, () => current)
export const dismissDemo = () => set({ state: 'idle', message: '' })

/** Same flag the app uses to know a refresh cookie may exist (see lib/token.ts). */
const HINT = 'invoiceiq-has-session'

/**
 * One-click demo. The server signs in as the demo admin without a password, so nothing secret is in this
 * bundle. The refresh cookie it sets lets the app bundle pick the session up on the next page load.
 */
export async function startDemo() {
  if (current.state === 'loading') return
  set({ state: 'loading', message: '' })
  try {
    const res = await fetch(`${import.meta.env.VITE_API_URL ?? '/api'}/auth/demo-login`, { method: 'POST', credentials: 'include' })
    if (res.ok) {
      try {
        localStorage.setItem(HINT, '1')
      } catch {
        /* storage blocked: the app falls back to signing in again */
      }
      location.assign('/dashboard')
      return
    }
    const body = (await res.json().catch(() => null)) as { message?: string } | null
    set({
      state: 'error',
      message:
        res.status === 429
          ? 'Too many tries in a minute. Wait a moment and try again.'
          : (res.status === 404 && body?.message) || 'The demo could not start. Try again, or create an account instead.',
    })
  } catch {
    set({ state: 'error', message: "Can't reach the server. Check your connection and try again." })
  }
}

export const hasSessionHint = () => {
  try {
    return localStorage.getItem(HINT) === '1'
  } catch {
    return false
  }
}
