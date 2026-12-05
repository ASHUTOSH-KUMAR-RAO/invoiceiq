import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page, type Route } from '@playwright/test'
import { authHeaders, joinAs, register, setTheme, signIn, uploadOne } from './helpers'

const WIDTHS = [375, 768, 1280, 1536]
const THEMES = ['light', 'dark'] as const
const SHOTS = new Set(['approvals-1280-light', 'approvals-drawer-375-dark', 'review-paid-1280-dark', 'review-pending-375-light', 'notifications-bell-1280-dark', 'audit-1280-light', 'settings-768-dark', 'vendor-1280-light'])

async function clean(page: Page, label: string) {
  await page.waitForTimeout(450)
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`), label).toEqual([])
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(overflow, `horizontal overflow: ${label}`).toBeLessThanOrEqual(0)
}

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const patch = (page: Page, re: RegExp, fn: (d: Json) => void) =>
  page.route(re, async (route: Route) => {
    if (route.request().method() !== 'GET') return route.continue()
    const res = await route.fetch()
    const body = (await res.json()) as Json
    fn(body.data)
    await route.fulfill({ response: res, json: body })
  })
const fail = (page: Page, re: RegExp) => page.route(re, (r) => r.fulfill({ status: 500, json: { success: false, message: 'boom', data: null, error: { code: 'server_error', message: 'Something went wrong.' } } }))

test('Phase 5 pages and states: axe + overflow, 4 widths x 2 themes', async ({ browser }) => {
  test.setTimeout(1_800_000)
  const ctx = await browser.newContext()
  const creds = await register(ctx)
  await signIn(ctx, creds)
  const admin = { context: ctx, creds, headers: await authHeaders(ctx, creds) }
  const approver = await joinAs(browser, admin, 'APPROVER', 'Arun Approver')
  const uploader = await joinAs(browser, admin, 'UPLOADER', 'Uma Uploader')
  const paidId = await uploadOne(uploader, 'inv-clean.pdf')
  const pendId = await uploadOne(uploader, 'inv-inter.pdf')
  const call = async (who: { context: typeof ctx; headers: Record<string, string> }, path: string, data: object = {}) => {
    const r = await who.context.request.post(`/api/${path}`, { headers: who.headers, data })
    expect(r.status(), path).toBeLessThan(300)
  }
  for (const id of [paidId, pendId]) {
    await call(approver, `invoices/${id}/mark-reviewed`)
    await call(approver, `invoices/${id}/submit`)
  }
  await call(admin, `invoices/${paidId}/approve`, { note: 'Looks right' })
  await call(admin, `invoices/${paidId}/pay`, { payment_date: '2026-12-05', method: 'NEFT', reference: 'REF-1001' })
  const members = ((await (await ctx.request.get('/api/orgs/current/members', { headers: admin.headers })).json()) as { data: { user_id: string; name: string }[] }).data
  await call(admin, `invoices/${paidId}/comments`, { body: 'Paid today, thanks @Arun Approver', mentions: [members.find((m) => m.name === 'Arun Approver')!.user_id] })
  const vendors = ((await (await ctx.request.get('/api/vendors', { headers: admin.headers })).json()) as { data: { items: { id: string; name: string }[] } }).data.items
  const vendorId = vendors[0].id

  const page = await ctx.newPage()
  const up = await uploader.context.newPage()

  for (const theme of THEMES) {
    await setTheme(page, theme)
    await setTheme(up, theme)
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 })
      await up.setViewportSize({ width, height: 900 })
      const at = `${width}px ${theme}`
      const shot = async (key: string, full = false) => SHOTS.has(`${key}-${width}-${theme}`) && (await page.screenshot({ path: `e2e/shots/p5-${key}-${width}-${theme}.png`, fullPage: full }))
      const visit = async (path: string, ready: () => Promise<unknown>) => { await page.goto(path); await ready() }

      // ── approvals: data, drawer, empty, error, wrong role
      await visit('/approvals', () => expect(page.getByRole('checkbox', { name: /Select/ }).first()).toBeVisible())
      await clean(page, `approvals ${at}`)
      await shot('approvals', true)
      await page.getByRole('checkbox', { name: /Select all|Select [A-Z]/ }).first().check()
      await clean(page, `approvals selected ${at}`)
      await page.getByRole('button', { name: /Preview/ }).first().click()
      await expect(page.getByRole('dialog').getByText('Validation')).toBeVisible()
      await clean(page, `approvals drawer ${at}`)
      await shot('approvals-drawer')
      await page.keyboard.press('Escape')
      await up.goto('/approvals')
      await expect(up.getByText('Approvers and admins only')).toBeVisible()
      await clean(up, `approvals uploader ${at}`)
      await page.route('**/api/invoices/inbox', (r) => r.fulfill({ json: { success: true, message: 'ok', error: null, data: { items: [] } } }))
      await visit('/approvals', () => expect(page.getByText('Nothing is waiting for you')).toBeVisible())
      await clean(page, `approvals empty ${at}`)
      await page.unroute('**/api/invoices/inbox')
      await fail(page, /\/api\/invoices\/inbox/)
      await visit('/approvals', () => expect(page.getByText('We couldn’t load your approvals.')).toBeVisible())
      await clean(page, `approvals error ${at}`)
      await page.unroute(/\/api\/invoices\/inbox/)

      // ── review: pending (real), paid (real), rejected / on hold / approved (patched), dialogs
      await visit(`/invoices/${pendId}`, () => expect(page.getByRole('region', { name: 'Approval' })).toBeVisible())
      await clean(page, `review pending ${at}`)
      await shot('review-pending', true)
      await visit(`/invoices/${paidId}`, () => expect(page.getByText('REF-1001')).toBeVisible())
      await clean(page, `review paid ${at}`)
      await shot('review-paid', true)
      await page.getByRole('combobox', { name: 'Add a comment' }).fill('Thanks @Ar')
      await expect(page.getByRole('option', { name: /Arun Approver/ })).toBeVisible()
      await clean(page, `comment mention list ${at}`)
      await page.getByRole('combobox', { name: 'Add a comment' }).fill('')

      for (const [status, extra] of [['REJECTED', { reason: 'GSTIN mismatch' }], ['ON_HOLD', {}], ['APPROVED', {}]] as const) {
        await patch(page, new RegExp(`/api/invoices/${pendId}$`), (d) => {
          d.status = status
          const w = d.workflow
          for (const k of Object.keys(w.actions)) w.actions[k] = { allowed: k === 'pay' && status === 'APPROVED', reason: k === 'pay' ? null : 'Not available right now.' }
          w.timeline = [...w.timeline, { id: 'x', action: status === 'REJECTED' ? 'reject' : status === 'ON_HOLD' ? 'hold' : 'approve', from_status: 'PENDING_APPROVAL', to_status: status, actor_name: 'Priya Nair', note: extra.reason ?? null, created_at: '2026-12-05T09:00:00Z' }]
        })
        await visit(`/invoices/${pendId}`, () => expect(page.getByRole('region', { name: 'Approval' })).toBeVisible())
        await clean(page, `review ${status} ${at}`)
        await page.unroute(new RegExp(`/api/invoices/${pendId}$`))
      }
      await visit(`/invoices/${pendId}`, () => expect(page.getByRole('region', { name: 'Approval' })).toBeVisible())
      await page.getByRole('region', { name: 'Approval' }).getByRole('button', { name: 'Reject' }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Reject' }).click()
      await expect(page.getByRole('dialog').getByText('Give a reason')).toBeVisible()
      await clean(page, `reject dialog error ${at}`)
      await page.keyboard.press('Escape')
      await patch(page, new RegExp(`/api/invoices/${pendId}$`), (d) => { d.status = 'APPROVED'; d.workflow.actions.pay = { allowed: true, reason: null } })
      await visit(`/invoices/${pendId}`, () => expect(page.getByRole('button', { name: 'Mark as paid' })).toBeVisible())
      await page.getByRole('button', { name: 'Mark as paid' }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Mark as paid' }).click()
      await expect(page.getByRole('dialog').getByText('Enter the payment reference')).toBeVisible()
      await clean(page, `pay dialog error ${at}`)
      await page.keyboard.press('Escape')
      await page.unroute(new RegExp(`/api/invoices/${pendId}$`))

      // ── invoices list with new statuses and due chips
      await visit('/invoices', () => expect(page.getByRole('listitem').filter({ hasText: 'Pending approval' }).first()).toBeVisible())
      await clean(page, `invoices statuses ${at}`)
      await page.getByRole('button', { name: 'Due in 7 days' }).click()
      await clean(page, `invoices due filter ${at}`)
      await page.getByRole('button', { name: 'Any due date' }).click()

      // ── notifications: bell, page, empty, error
      await visit('/dashboard', () => expect(page.getByRole('button', { name: /Notifications, \d+ unread/ })).toBeVisible())
      await clean(page, `dashboard ${at}`)
      await page.getByRole('button', { name: /Notifications/ }).click()
      await expect(page.getByRole('button', { name: /needs your approval/ }).first()).toBeVisible()
      await clean(page, `bell open ${at}`)
      await shot('notifications-bell')
      await page.keyboard.press('Escape')
      await visit('/notifications', () => expect(page.getByRole('listitem').first()).toBeVisible())
      await clean(page, `notifications ${at}`)
      await page.route(/\/api\/notifications\?/, (r) => r.fulfill({ json: { success: true, message: 'ok', error: null, data: { items: [], unread: 0, next_cursor: null } } }))
      await visit('/notifications', () => expect(page.getByText('You’re all caught up').first()).toBeVisible())
      await clean(page, `notifications empty ${at}`)
      await page.unroute(/\/api\/notifications\?/)
      await fail(page, /\/api\/notifications\?/)
      await visit('/notifications', () => expect(page.getByText('We couldn’t load your notifications.')).toBeVisible())
      await clean(page, `notifications error ${at}`)
      await page.unroute(/\/api\/notifications\?/)

      // ── vendors
      await visit('/vendors', () => expect(page.getByRole('link', { name: vendors[0].name })).toBeVisible())
      await clean(page, `vendors ${at}`)
      await page.getByLabel('Search vendors by name or GSTIN').fill('zzzz-none')
      await expect(page.getByText('No matching vendors')).toBeVisible()
      await clean(page, `vendors empty ${at}`)
      await fail(page, /\/api\/vendors\?/)
      await visit('/vendors', () => expect(page.getByText('We couldn’t load your vendors.')).toBeVisible())
      await clean(page, `vendors error ${at}`)
      await page.unroute(/\/api\/vendors\?/)
      await visit(`/vendors/${vendorId}`, () => expect(page.getByRole('heading', { level: 1 })).toBeVisible())
      await expect(page.getByRole('link', { name: /Open|Sharma|Bengaluru/ }).first()).toBeVisible()
      await clean(page, `vendor detail ${at}`)
      await shot('vendor', true)
      await page.getByRole('button', { name: 'Edit' }).click()
      await page.getByLabel('Contact email').fill('nope')
      await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
      await expect(page.getByText('Enter a valid email address.')).toBeVisible()
      await clean(page, `vendor edit error ${at}`)
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Merge' }).click()
      await expect(page.getByRole('dialog').getByText('Merge into another vendor')).toBeVisible()
      await clean(page, `vendor merge ${at}`)
      await page.keyboard.press('Escape')
      await visit('/vendors/00000000-0000-4000-8000-000000000000', () => expect(page.getByText('Vendor not found')).toBeVisible())
      await clean(page, `vendor missing ${at}`)

      // ── audit (admin) and settings
      await visit('/audit', () => expect(page.getByRole('region', { name: /Changes made by/ }).first()).toBeVisible())
      await clean(page, `audit ${at}`)
      await shot('audit')
      await page.getByLabel('From').fill('2099-01-01')
      await expect(page.getByText('Nothing matches')).toBeVisible()
      await clean(page, `audit empty ${at}`)
      await fail(page, /\/api\/audit-log\?/)
      await visit('/audit', () => expect(page.getByText('We couldn’t load the audit log.')).toBeVisible())
      await clean(page, `audit error ${at}`)
      await page.unroute(/\/api\/audit-log\?/)
      await up.goto('/audit')
      await expect(up.getByText('Admins only')).toBeVisible()
      await clean(up, `audit uploader ${at}`)

      await visit('/settings', () => expect(page.getByRole('region', { name: 'Approval rules' })).toBeVisible())
      await clean(page, `settings ${at}`)
      await shot('settings', true)
      await page.getByRole('region', { name: 'Approval rules' }).getByLabel('Up to (₹)').first().fill('0')
      await page.getByRole('button', { name: 'Save rules' }).click()
      await expect(page.getByRole('alert').filter({ hasText: 'above ₹0' })).toBeVisible()
      await clean(page, `settings error ${at}`)
      await up.goto('/settings')
      await expect(up.getByText('Only admins can change these rules.')).toBeVisible()
      await clean(up, `settings uploader ${at}`)

      // ── mobile menu
      if (width === 375) {
        await visit('/dashboard', () => expect(page.getByRole('button', { name: /menu/i })).toBeVisible())
        await page.getByRole('button', { name: /menu/i }).click()
        await expect(page.getByRole('link', { name: 'Audit log' })).toBeVisible()
        await clean(page, `mobile menu ${at}`)
        await page.keyboard.press('Escape')
      }
    }
  }
})
