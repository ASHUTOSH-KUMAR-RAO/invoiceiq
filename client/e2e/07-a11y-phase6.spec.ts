import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { register, setTheme, signIn } from './helpers'

// Needs the demo workspace: `npm run seed:demo` (API on :8000, Vite on :5173).
const WIDTHS = [375, 768, 1280, 1536]
const THEMES = ['light', 'dark'] as const
const SHOTS = new Set(['dashboard-1280-light', 'dashboard-1280-dark', 'dashboard-375-light', 'reports-1280-light', 'invoices-export-768-dark', 'settings-tally-1280-light'])
const DEMO = { admin: { email: 'demo-admin@invoiceiq.demo', password: 'DemoPass#2026' }, uploader: { email: 'demo-uploader@invoiceiq.demo', password: 'DemoPass#2026' } }

async function clean(page: Page, label: string) {
  await page.waitForTimeout(1300) // count-up and chart entrance finish
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`), label).toEqual([])
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(overflow, `horizontal overflow: ${label}`).toBeLessThanOrEqual(0)
}

const failing = (page: Page, re: RegExp) => page.route(re, (r) => r.fulfill({ status: 500, json: { success: false, message: 'boom', data: null, error: { code: 'server_error', details: null } } }))

test('Phase 6 pages and states: axe + overflow, 4 widths x 2 themes', async ({ browser }) => {
  test.setTimeout(2_400_000)
  const adminCtx = await browser.newContext()
  await signIn(adminCtx, DEMO.admin)
  const upCtx = await browser.newContext()
  await signIn(upCtx, DEMO.uploader)
  const freshCtx = await browser.newContext()
  await signIn(freshCtx, await register(freshCtx)) // a workspace with nothing in it
  const page = await adminCtx.newPage()
  const up = await upCtx.newPage()
  const fresh = await freshCtx.newPage()

  for (const theme of THEMES) {
    for (const p of [page, up, fresh]) await setTheme(p, theme)
    for (const width of WIDTHS) {
      for (const p of [page, up, fresh]) await p.setViewportSize({ width, height: 900 })
      const at = `${width}px ${theme}`
      const shot = async (key: string, full = true) => SHOTS.has(`${key}-${width}-${theme}`) && (await page.screenshot({ path: `e2e/shots/p6-${key}-${width}-${theme}.png`, fullPage: full }))

      // ── dashboard: full, loading, error, empty, other role, custom range
      await page.goto('/dashboard')
      await expect(page.getByRole('list', { name: 'Key figures' })).toBeVisible()
      await expect(page.getByRole('img', { name: /Monthly spend/ })).toBeVisible()
      await expect(page.getByRole('img', { name: /next 30 days/ })).toBeVisible()
      await clean(page, `dashboard ${at}`)
      await shot('dashboard')
      await page.getByText('View as table').first().click()
      await expect(page.getByRole('table', { name: /Monthly spend/ })).toBeVisible()
      await clean(page, `dashboard table open ${at}`)
      await page.getByRole('button', { name: 'Custom' }).click()
      await clean(page, `dashboard custom range ${at}`)
      await page.getByLabel('From').fill('2030-01-01') // after "to": must say so, not crash
      await expect(page.getByText('Pick a start date that is on or before the end date.')).toBeVisible()
      await clean(page, `dashboard bad range ${at}`)

      await page.route('**/api/analytics/overview**', async (r) => { await new Promise((ok) => setTimeout(ok, 4000)); await r.continue().catch(() => undefined) })
      await page.goto('/dashboard')
      await expect(page.getByRole('status', { name: 'Loading key figures' })).toBeVisible()
      await clean(page, `dashboard loading ${at}`)
      await page.unroute('**/api/analytics/overview**')

      await failing(page, /\/api\/analytics\/overview/)
      await page.goto('/dashboard')
      await expect(page.getByText('We couldn’t load the dashboard numbers.')).toBeVisible()
      await clean(page, `dashboard error ${at}`)
      await page.unroute(/\/api\/analytics\/overview/)

      await fresh.goto('/dashboard')
      await expect(fresh.getByRole('heading', { name: 'Start with one invoice' })).toBeVisible()
      await clean(fresh, `dashboard empty ${at}`)
      await up.goto('/dashboard')
      await expect(up.getByRole('list', { name: 'Key figures' })).toBeVisible()
      await clean(up, `dashboard uploader ${at}`)

      // ── reports: data, empty month, error, wrong role
      await page.goto('/reports')
      await expect(page.getByRole('list', { name: 'Input tax credit totals' })).toBeVisible()
      await expect(page.getByText(/Excluded: GSTIN problems/)).toBeVisible()
      await clean(page, `reports ${at}`)
      await shot('reports')
      await page.getByLabel('Month').fill('2020-01')
      await expect(page.getByText('No invoices for this month')).toBeVisible()
      await clean(page, `reports empty ${at}`)
      await failing(page, /\/api\/analytics\/gst/)
      await page.getByLabel('Month').fill('2020-02')
      await expect(page.getByText('We couldn’t load the GST report.')).toBeVisible()
      await clean(page, `reports error ${at}`)
      await page.unroute(/\/api\/analytics\/gst/)
      await up.goto('/reports')
      await expect(up.getByText('Reports are for approvers and admins')).toBeVisible()
      await clean(up, `reports uploader ${at}`)

      // ── invoices: export menu, saved views
      await page.goto('/invoices')
      await expect(page.getByRole('button', { name: /Export/ })).toBeVisible()
      await expect(up.getByRole('button', { name: /Export/ })).toHaveCount(0)
      await page.getByRole('button', { name: /Export/ }).click()
      await expect(page.getByRole('menuitem', { name: /Tally XML/ })).toBeVisible()
      await clean(page, `invoices export menu ${at}`)
      await shot('invoices-export', false)
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Approved', exact: true }).click()
      await page.getByRole('button', { name: 'Save current filters' }).click()
      await page.getByRole('button', { name: 'Save', exact: true }).click()
      await expect(page.getByText('Give the view a name.')).toBeVisible()
      await clean(page, `saved view form error ${at}`)
      await page.getByRole('button', { name: 'Cancel' }).click()
      await failing(page, /\/api\/views/)
      await page.goto('/invoices')
      await expect(page.getByRole('combobox', { name: 'Saved views' })).toBeVisible()
      await clean(page, `saved views error ${at}`)
      await page.unroute(/\/api\/views/)

      // ── settings: Tally ledgers (admin edits, uploader doesn't see it)
      await page.goto('/settings')
      await expect(page.getByRole('heading', { name: 'Tally ledgers' })).toBeVisible()
      await clean(page, `settings tally ${at}`)
      await shot('settings-tally')
      await page.getByLabel('CGST ledger').fill('')
      await page.getByLabel('Voucher type').fill('Purchase GST')
      await page.getByRole('button', { name: 'Save ledgers' }).click()
      await expect(page.getByText('CGST ledger can’t be empty.')).toBeVisible()
      await clean(page, `settings tally error ${at}`)
      await up.goto('/settings')
      await expect(up.getByRole('heading', { name: 'Approval rules' })).toBeVisible()
      await expect(up.getByRole('heading', { name: 'Tally ledgers' })).toHaveCount(0)
    }
  }
})

test('exports download real files and the saved view round-trips', async ({ browser }) => {
  const ctx = await browser.newContext()
  await signIn(ctx, DEMO.admin)
  const page = await ctx.newPage()
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/invoices')
  await page.getByRole('button', { name: 'Approved', exact: true }).click()
  for (const [label, ext] of [['CSV', 'csv'], ['Excel', 'xlsx'], ['Tally XML', 'xml']] as const) {
    const done = page.waitForEvent('download')
    await page.getByRole('button', { name: /Export/ }).click()
    await page.getByRole('menuitem', { name: new RegExp(label) }).click()
    const d = await done
    expect(d.suggestedFilename()).toMatch(new RegExp(`\\.${ext}$`))
    expect((await d.createReadStream().then((s) => new Promise<number>((ok) => { let n = 0; s.on('data', (c: Buffer) => (n += c.length)); s.on('end', () => ok(n)) }))) > 500).toBe(true)
  }
  const name = `E2E view ${Date.now()}`
  await page.getByRole('button', { name: 'Save current filters' }).click()
  await page.getByLabel('View name').fill(name)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('View saved')).toBeVisible()
  await page.reload()
  await page.getByRole('combobox', { name: 'Saved views' }).selectOption({ label: name })
  await expect(page.getByRole('button', { name: 'Approved', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: `Delete view ${name}` }).click()
  await expect(page.getByText('View deleted')).toBeVisible()
})
