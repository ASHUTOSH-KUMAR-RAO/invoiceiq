import { z } from 'zod'
import { ROLES } from './types'

export const passwordChecks = (pw: string) => [
  { ok: pw.length >= 8 && pw.length <= 72, label: '8 to 72 characters' },
  { ok: /[A-Za-z]/.test(pw), label: 'A letter' },
  { ok: /\d/.test(pw), label: 'A number' },
]

export const passwordStrength = (pw: string): 'empty' | 'weak' | 'good' | 'strong' => {
  if (!pw) return 'empty'
  if (!passwordChecks(pw).every((c) => c.ok)) return 'weak'
  return pw.length >= 12 && /[^A-Za-z0-9]/.test(pw) ? 'strong' : 'good'
}

const email = z.string().trim().min(1, 'Enter your email').email('Enter a valid email address')
const password = z
  .string()
  .min(8, 'Use at least 8 characters')
  .max(72, 'Use at most 72 characters')
  .regex(/[A-Za-z]/, 'Include at least one letter')
  .regex(/\d/, 'Include at least one number')
const name = z.string().trim().min(1, 'Enter your name').max(120, 'Keep it under 120 characters')

export const loginSchema = z.object({ email, password: z.string().min(1, 'Enter your password') })
export const registerSchema = z.object({
  name,
  email,
  organization_name: z.string().trim().min(2, 'Enter your company name').max(120, 'Keep it under 120 characters'),
  password,
})
export const joinSchema = z.object({ name, password })
export const inviteSchema = z.object({ email, role: z.enum(ROLES as [string, ...string[]]) })

export type LoginValues = z.infer<typeof loginSchema>
export type RegisterValues = z.infer<typeof registerSchema>
export type JoinValues = z.infer<typeof joinSchema>
export type InviteValues = z.infer<typeof inviteSchema>
