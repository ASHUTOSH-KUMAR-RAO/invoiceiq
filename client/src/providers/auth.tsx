import { useQueryClient } from '@tanstack/react-query'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ApiError, api, authEvents, get, refreshSession, send } from '@/lib/api'
import { sessionHint, tokenStore } from '@/lib/token'
import type { Me, Role, SessionPayload } from '@/lib/types'

type Status = 'loading' | 'authenticated' | 'anonymous' | 'error'

type AuthCtx = {
  status: Status
  me: Me | null
  role: Role | null
  retry: () => void
  login: (email: string, password: string) => Promise<void>
  register: (body: { name: string; email: string; organization_name: string; password: string }) => Promise<void>
  applySession: (s: SessionPayload) => void
  refreshMe: () => Promise<void>
  logout: () => Promise<void>
}

const AuthContext = createContext<AuthCtx | null>(null)
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('invoiceiq-auth') : null

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const [status, setStatus] = useState<Status>(() => (sessionHint.has() ? 'loading' : 'anonymous'))
  const [me, setMe] = useState<Me | null>(null)

  const applySession = useCallback((s: SessionPayload) => {
    tokenStore.set(s.access_token)
    sessionHint.set(true)
    setMe(s.me)
    setStatus('authenticated')
  }, [])

  const clear = useCallback(() => {
    tokenStore.set(null)
    sessionHint.set(false)
    setMe(null)
    setStatus('anonymous')
    queryClient.clear()
  }, [queryClient])

  const bootstrap = useCallback(() => {
    if (!sessionHint.has()) return setStatus('anonymous')
    setStatus('loading')
    refreshSession()
      .then(applySession)
      .catch((e: unknown) => {
        if (e instanceof ApiError && e.status !== null) clear()
        else setStatus('error') // offline or server down: let the user retry instead of signing out
      })
  }, [applySession, clear])

  useEffect(() => {
    bootstrap()
  }, [bootstrap])

  useEffect(() => {
    const onSignedOut = () => clear()
    authEvents.addEventListener('signed-out', onSignedOut)
    const onMessage = (e: MessageEvent) => e.data === 'logout' && clear()
    channel?.addEventListener('message', onMessage)
    return () => {
      authEvents.removeEventListener('signed-out', onSignedOut)
      channel?.removeEventListener('message', onMessage)
    }
  }, [clear])

  const login = useCallback(
    async (email: string, password: string) => {
      applySession(await send<SessionPayload>('post', '/auth/login', { email, password }))
    },
    [applySession],
  )
  const register = useCallback<AuthCtx['register']>(
    async (body) => applySession(await send<SessionPayload>('post', '/auth/register', body)),
    [applySession],
  )
  const refreshMe = useCallback(async () => setMe(await get<Me>('/auth/me')), [])
  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout')
    } catch {
      /* the cookie is cleared server-side when reachable; locally we sign out regardless */
    }
    channel?.postMessage('logout')
    clear()
  }, [clear])

  const value = useMemo<AuthCtx>(
    () => ({ status, me, role: me?.active_organization.role ?? null, retry: bootstrap, login, register, applySession, refreshMe, logout }),
    [status, me, bootstrap, login, register, applySession, refreshMe, logout],
  )
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>')
  return ctx
}
