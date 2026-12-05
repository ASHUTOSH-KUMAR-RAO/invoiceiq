import axios, { AxiosError } from 'axios'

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

export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL ?? '/api',
  timeout: 15_000,
  headers: { Accept: 'application/json' },
})

api.interceptors.response.use(
  (res) => res,
  (err: AxiosError<ApiEnvelope<unknown>>) => {
    if (err.response) {
      const body = err.response.data
      return Promise.reject(
        new ApiError(
          body?.message ?? 'The server returned an unexpected response.',
          err.response.status,
          body?.error?.code ?? 'http_error',
          body?.error?.details,
        ),
      )
    }
    const timedOut = err.code === 'ECONNABORTED'
    return Promise.reject(
      new ApiError(
        timedOut ? 'The server took too long to respond. Try again.' : 'Cannot reach the server. Check your connection.',
        null,
        timedOut ? 'timeout' : 'network_error',
      ),
    )
  },
)

/** Unwraps the envelope and returns `data`. */
export async function get<T>(url: string): Promise<T> {
  const res = await api.get<ApiEnvelope<T>>(url)
  return res.data.data as T
}
