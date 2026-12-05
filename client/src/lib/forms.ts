import type { FieldValues, Path, UseFormSetError } from 'react-hook-form'
import { ApiError } from './api'

/** Maps a backend error onto form fields where possible; returns a form-level message otherwise. */
export function applyServerError<T extends FieldValues>(err: unknown, setError: UseFormSetError<T>): string | null {
  if (!(err instanceof ApiError)) return 'Something went wrong. Try again.'
  if (err.code === 'email_taken') {
    setError('email' as Path<T>, { message: 'An account with this email already exists. Try signing in.' })
    return null
  }
  if (err.code === 'validation_error' && Array.isArray(err.details)) {
    let mapped = false
    for (const d of err.details as { field: string; message: string }[]) {
      if (d.field) {
        setError(d.field as Path<T>, { message: d.message })
        mapped = true
      }
    }
    if (mapped) return null
  }
  return err.message
}
