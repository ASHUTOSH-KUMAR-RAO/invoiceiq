import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { authHeaders, register, seedInvoices, setTheme, signIn } from './helpers'

const WIDTHS = [375, 768, 1280, 1536]
const THEMES = ['light', 'dark'] as const
const MOCK = '00000000-0000-4000-8000-0000000000ff'

async function clean(page: Page, label: string) {
  await page.waitForTimeout(450) // page-enter fade must finish, or axe samples half-transparent colours
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`), label).toEqual([])
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(overflow, `horizontal overflow: ${label}`).toBeLessThanOrEqual(0)
}

const detail = (over: Record<string, unknown>) => ({
  success: true, message: 'ok', error: null,
  data: {
    id: MOCK, status: 'FAILED', stage: null, error_message: 'We couldn’t extract fields from this invoice. You can try again.', filename: 'mock.pdf', vendor_id: null, vendor_name: null,
    vendor_gstin: null, invoice_number: null, invoice_date: null, due_date: null, currency: 'INR', total: null, extraction_source: null, fallback_reason: null, errors_open: 0, warnings_open: 0,
    has_thumbnail: false, created_at: '2026-12-05T08:00:00Z', updated_at: '2026-12-05T08:00:00Z', vendor_address: null, buyer_name: null, buyer_gstin: null, place_of_supply: null,
    subtotal: null, cgst: null, sgst: null, igst: null, cess: null, discount: null, round_off: null, model: null, prompt_version: null, reviewed_at: null, reviewed_by: null, field_meta: {},
    line_items: [], issues: [], pages: [{ page_number: 1, width: 1200, height: 1600 }],
    document: { id: MOCK, original_filename: 'mock.pdf', content_type: 'application/pdf', size_bytes: 1, page_count: 1, status: 'OCR_DONE', progress: 100, stage: 'Done', error_code: null, error_message: null, ocr_engine: 'PDF_TEXT', ocr_confidence: 100, has_thumbnail: false, uploaded_by: null, created_at: '2026-12-05T08:00:00Z', started_at: null, completed_at: null },
    ...over,
  },
})

test('a11y + no horizontal overflow on every new page and state, 4 widths x 2 themes', async ({ page, context }) => {
  test.setTimeout(900_000)
  const creds = await register(context)
  await signIn(context, creds)
  await seedInvoices(context, creds, ['inv-clean.pdf', 'inv-bad.pdf', 'inv-inter.pdf'])
  const list = (await (await context.request.get('/api/invoices?limit=50', { headers: await authHeaders(context, creds) })).json()) as { data: { items: { id: string; invoice_number: string; status: string }[] } }
  const bad = list.data.items.find((i) => i.invoice_number === 'INV-2026-0099')!
  const ready = list.data.items.find((i) => i.status === 'READY_FOR_APPROVAL' && i.invoice_number !== 'INV-2026-0099')!
  const shots = new Set(['dashboard-1280-dark', 'invoices-375-dark', 'review-bad-1280-light', 'review-ready-1280-dark', 'review-bad-details-375-light'])

  for (const theme of THEMES) {
    await setTheme(page, theme)
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 })
      const shot = async (key: string, full = false) => shots.has(`${key}-${width}-${theme}`) && (await page.screenshot({ path: `e2e/shots/${key}-${width}-${theme}.png`, fullPage: full }))
      const at = `${width}px ${theme}`

      await page.goto('/dashboard')
      await expect(page.getByRole('link', { name: /Needs review/ })).toBeVisible()
      await expect(page.getByText('Recent documents')).toBeVisible()
      await clean(page, `dashboard ${at}`)
      await shot('dashboard', true)

      await page.goto('/invoices')
      await expect(page.getByRole('listitem').filter({ hasText: 'inv-bad.pdf' }).first()).toBeVisible()
      await clean(page, `invoices ${at}`)
      await shot('invoices', true)
      await page.getByText('More filters').click()
      await clean(page, `invoices filters ${at}`)

      for (const [name, id] of [['review-bad', bad.id], ['review-ready', ready.id]] as const) {
        await page.goto(`/invoices/${id}`)
        await expect(page.locator('#f-total')).toBeVisible()
        await page.locator('#f-total').scrollIntoViewIfNeeded()
        await clean(page, `${name} details ${at}`)
        await shot(name, false)
        if (width < 1024) {
          await page.getByRole('tab', { name: 'Document' }).click()
          await expect(page.locator('[data-field-box]').first()).toBeVisible()
          await clean(page, `${name} document tab ${at}`)
          await page.getByRole('tab', { name: 'Details' }).click()
        }
      }
      await shot('review-bad-details', false)

      // dialogs and the inline resolve form on the review screen
      await page.goto(`/invoices/${bad.id}`)
      await expect(page.locator('#f-total')).toBeVisible()
      await page.locator('body').click({ position: { x: 2, y: 2 } })
      await page.keyboard.press('?')
      await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible()
      await clean(page, `shortcuts dialog ${at}`)
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Re-extract' }).click()
      await expect(page.getByRole('dialog', { name: 'Extract this invoice again?' })).toBeVisible()
      await clean(page, `re-extract dialog ${at}`)
      await page.keyboard.press('Escape')
      const resolve = page.getByRole('button', { name: 'Resolve…' }).first()
      if (await resolve.count()) {
        await resolve.click()
        await clean(page, `resolve form ${at}`)
      }

      // states that are hard to reach for real: extracting, failed, never extracted, error, loading
      await page.route(`**/api/invoices/${MOCK}`, (r) => r.fulfill({ json: detail({ status: 'EXTRACTING', stage: 'Validating', error_message: null }) }))
      await page.goto(`/invoices/${MOCK}`)
      await expect(page.getByRole('heading', { name: 'Validating…' })).toBeVisible()
      await clean(page, `extracting ${at}`)
      await page.unroute(`**/api/invoices/${MOCK}`)
      await page.route(`**/api/invoices/${MOCK}`, (r) => r.fulfill({ json: detail({}) }))
      await page.goto(`/invoices/${MOCK}`)
      await expect(page.getByText('We couldn’t extract the fields')).toBeVisible()
      await clean(page, `failed ${at}`)
      await page.unroute(`**/api/invoices/${MOCK}`)
      await page.route(`**/api/invoices/${MOCK}`, (r) => r.fulfill({ status: 500, json: { success: false, message: 'Something went wrong on our side.', data: null, error: { code: 'internal_error', details: null } } }))
      await page.goto(`/invoices/${MOCK}`)
      await expect(page.getByText('We couldn’t load this invoice')).toBeVisible({ timeout: 20_000 })
      await clean(page, `load error ${at}`)
      await page.unroute(`**/api/invoices/${MOCK}`)
      await page.route(`**/api/invoices/${MOCK}`, async (r) => {
        await new Promise((res) => setTimeout(res, 1500))
        await r.fulfill({ json: detail({}) }).catch(() => undefined)
      })
      await page.goto(`/invoices/${MOCK}`)
      await expect(page.getByRole('status', { name: 'Loading invoice' })).toBeVisible()
      await clean(page, `loading ${at}`)
      await expect(page.getByRole('status', { name: 'Loading invoice' })).toHaveCount(0, { timeout: 10_000 })
      await page.unroute(`**/api/invoices/${MOCK}`)
    }
  }
})
