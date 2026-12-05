import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios'
import { sessionHint, tokenStore } from './token'
import type { SessionPayload } from './types'

/** Backend envelope: { success, message, data, error } */
export type ApiEnvelope<T> = {
  success: boolean
  message: string
  data: T | null
  error: { code: string; details: unknown } | null
}

export class ApiError extends Error {
  status: number | null
  code: string
  details: unknown

  constructor(message: string, status: number | null, code: string, details: unknown = null) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

declare module 'axios' {
  interface InternalAxiosRequestConfig {
    _retried?: boolean
  }
}

const config = {
  baseURL: import.meta.env.VITE_API_URL ?? '/api',
  timeout: 15_000,
  withCredentials: true,
  headers: { Accept: 'application/json' },
}

export const API_BASE = config.baseURL
export const api = axios.create(config)
/** No interceptors: used for the refresh call itself so it can't recurse. */
const plain = axios.create(config)

export const authEvents = new EventTarget()
export const emitSignedOut = () => authEvents.dispatchEvent(new Event('signed-out'))

function toApiError(err: AxiosError<ApiEnvelope<unknown>>): ApiError {
  if (err.response) {
    const body = err.response.data
    return new ApiError(
      body?.message ?? 'The server returned an unexpected response.',
      err.response.status,
      body?.error?.code ?? 'http_error',
      body?.error?.details,
    )
  }
  const timedOut = err.code === 'ECONNABORTED'
  return new ApiError(
    timedOut ? 'The server took too long to respond. Try again.' : 'Cannot reach the server. Check your connection.',
    null,
    timedOut ? 'timeout' : 'network_error',
  )
}

plain.interceptors.response.use(
  (r) => r,
  (e: AxiosError<ApiEnvelope<unknown>>) => Promise.reject(toApiError(e)),
)

api.interceptors.request.use((cfg) => {
  const t = tokenStore.get()
  if (t) cfg.headers.set('Authorization', `Bearer ${t}`)
  return cfg
})

// One refresh at a time per tab (shared promise) and per browser (Web Lock),
// so two tabs never present the same single-use refresh cookie.
let inflight: Promise<SessionPayload> | null = null

const withLock = <T>(fn: () => Promise<T>): Promise<T> =>
  'locks' in navigator ? navigator.locks.request('invoiceiq-refresh', fn) : fn()

export function refreshSession(): Promise<SessionPayload> {
  inflight ??= withLock(async () => {
    const res = await plain.post<ApiEnvelope<SessionPayload>>('/auth/refresh')
    const data = res.data.data as SessionPayload
    tokenStore.set(data.access_token)
    sessionHint.set(true)
    return data
  }).finally(() => {
    inflight = null
  })
  return inflight
}

const NO_REFRESH = ['/auth/login', '/auth/register', '/auth/refresh', '/invitations/']

api.interceptors.response.use(
  (r) => r,
  async (err: AxiosError<ApiEnvelope<unknown>>) => {
    const apiError = toApiError(err)
    const cfg = err.config as InternalAxiosRequestConfig | undefined
    const refreshable =
      apiError.status === 401 &&
      cfg &&
      !cfg._retried &&
      !NO_REFRESH.some((p) => cfg.url?.includes(p)) &&
      ['invalid_token', 'not_authenticated'].includes(apiError.code)
    if (!refreshable) return Promise.reject(apiError)
    cfg._retried = true
    try {
      await refreshSession()
    } catch (refreshErr) {
      if (refreshErr instanceof ApiError && refreshErr.status === 401) {
        tokenStore.set(null)
        sessionHint.set(false)
        emitSignedOut()
      }
      return Promise.reject(apiError)
    }
    return api.request(cfg)
  },
)

/** Unwraps the envelope and returns `data`. */
export async function get<T>(url: string): Promise<T> {
  return (await api.get<ApiEnvelope<T>>(url)).data.data as T
}
export async function send<T>(method: 'post' | 'patch' | 'put' | 'delete', url: string, body?: unknown): Promise<T> {
  return (await api.request<ApiEnvelope<T>>({ method, url, data: body })).data.data as T
}
