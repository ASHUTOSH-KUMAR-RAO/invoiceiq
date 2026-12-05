import type { Browser, BrowserContext, Page } from '@playwright/test'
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

export const authHeaders = async (context: BrowserContext, creds: Creds) => {
  const login = await context.request.post('/api/auth/login', { headers: ORIGIN, data: creds })
  return { ...ORIGIN, Authorization: `Bearer ${((await login.json()) as { data: { access_token: string } }).data.access_token}` }
}

export const savedCreds = (): Creds => JSON.parse(readFileSync(AUTH, 'utf8')) as Creds

export async function signIn(context: BrowserContext, creds: Creds) {
  const res = await context.request.post('/api/auth/login', { headers: ORIGIN, data: creds })
  if (!res.ok()) throw new Error(`login failed: ${res.status()}`)
  await context.addInitScript(() => localStorage.setItem('invoiceiq-has-session', '1'))
}

export const setTheme = (page: Page, theme: 'light' | 'dark') => page.addInitScript((t) => localStorage.setItem('invoiceiq-theme', t), theme)

/** Uploads sample files straight to the API and waits until every invoice has been extracted. */
export async function seedInvoices(context: BrowserContext, creds: Creds, names: string[]) {
  const login = await context.request.post('/api/auth/login', { headers: ORIGIN, data: creds })
  const auth = { ...ORIGIN, Authorization: `Bearer ${((await login.json()) as { data: { access_token: string } }).data.access_token}` }
  for (const name of names) {
    const res = await context.request.post('/api/documents', {
      headers: auth,
      multipart: { files: { name, mimeType: 'application/pdf', buffer: readFileSync(sample(name)) } },
    })
    if (res.status() !== 202) throw new Error(`upload ${name} failed: ${res.status()}`)
  }
  for (let i = 0; i < 120; i++) {
    const res = await context.request.get('/api/invoices?limit=50', { headers: auth })
    const items = ((await res.json()) as { data: { items: { status: string; filename: string }[] } }).data.items
    if (items.length >= names.length && items.every((it) => it.status !== 'EXTRACTING')) return
    await new Promise((r) => setTimeout(r, 1000))
  }
  throw new Error('invoices were not extracted in time')
}

export type Member = { context: BrowserContext; creds: Creds; headers: Record<string, string>; name: string }

/** An admin invites someone, who accepts through the API and gets a browser context of their own. */
export async function joinAs(
  browser: Browser,
  admin: { context: BrowserContext; creds: Creds },
  role: 'APPROVER' | 'UPLOADER' | 'ADMIN',
  name: string,
): Promise<Member> {
  const adminAuth = await authHeaders(admin.context, admin.creds)
  const email = `${name.toLowerCase().replace(/\W+/g, '.')}-${Date.now()}@example.com`
  const inv = await admin.context.request.post('/api/orgs/current/invitations', { headers: adminAuth, data: { email, role } })
  const token = ((await inv.json()) as { data: { invite_link: string } }).data.invite_link.split('token=')[1]
  const context = await browser.newContext()
  const creds = { email, password: 'Sup3rSecret1' }
  const res = await context.request.post('/api/invitations/accept', { headers: ORIGIN, data: { token, name, password: creds.password } })
  if (!res.ok()) throw new Error(`accept failed: ${res.status()}`)
  await signIn(context, creds)
  return { context, creds, headers: await authHeaders(context, creds), name }
}

/** Uploads one sample as `who` and waits until its fields are extracted. Returns the invoice id. */
export async function uploadOne(who: { context: BrowserContext; headers: Record<string, string> }, name: string): Promise<string> {
  const up = await who.context.request.post('/api/documents', { headers: who.headers, multipart: { files: { name, mimeType: 'application/pdf', buffer: readFileSync(sample(name)) } } })
  if (up.status() !== 202) throw new Error(`upload ${name} failed: ${up.status()}`)
  for (let i = 0; i < 120; i++) {
    const res = await who.context.request.get('/api/invoices?limit=50', { headers: who.headers })
    const item = ((await res.json()) as { data: { items: { id: string; status: string; filename: string }[] } }).data.items.find((it) => it.filename === name)
    if (item && item.status !== 'EXTRACTING' && item.status !== 'FAILED') return item.id
    await new Promise((r) => setTimeout(r, 1000))
  }
  throw new Error(`${name} was not extracted in time`)
}
