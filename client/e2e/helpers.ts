import type { BrowserContext, Page } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))

const AUTH = path.join(here, '.auth.json')
const ORIGIN = { Origin: 'http://localhost:5173' }
export const sample = (name: string) => path.join(here, '.samples', name)

export type Creds = { email: string; password: string }

export async function register(context: BrowserContext): Promise<Creds> {
  const creds = { email: `e2e-${Date.now()}@example.com`, password: 'Sup3rSecret1' }
  const res = await context.request.post('/api/auth/register', {
    headers: ORIGIN,
    data: { name: 'Priya Nair', email: creds.email, organization_name: 'Nair Traders', password: creds.password },
  })
  if (!res.ok()) throw new Error(`register failed: ${res.status()}`)
  writeFileSync(AUTH, JSON.stringify(creds))
  return creds
}

export const savedCreds = (): Creds => JSON.parse(readFileSync(AUTH, 'utf8')) as Creds

export async function signIn(context: BrowserContext, creds: Creds) {
  const res = await context.request.post('/api/auth/login', { headers: ORIGIN, data: creds })
  if (!res.ok()) throw new Error(`login failed: ${res.status()}`)
  await context.addInitScript(() => localStorage.setItem('invoiceiq-has-session', '1'))
}

export const setTheme = (page: Page, theme: 'light' | 'dark') => page.addInitScript((t) => localStorage.setItem('invoiceiq-theme', t), theme)
