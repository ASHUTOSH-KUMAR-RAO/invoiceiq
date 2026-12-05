import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page, type Route } from '@playwright/test'
import { register, sample, setTheme, signIn } from './helpers'

const doc = (over: Record<string, unknown>) => ({
  id: '00000000-0000-4000-8000-000000000001',
  original_filename: 'invoice.pdf',
  content_type: 'application/pdf',
  size_bytes: 120_000,
  page_count: 2,
  status: 'QUEUED',
  progress: 0,
  stage: 'Queued',
  error_code: null,
  error_message: null,
  ocr_engine: null,
  ocr_confidence: null,
  has_thumbnail: false,
  uploaded_by: { id: 'u1', name: 'Priya Nair' },
  created_at: '2026-12-05T08:00:00Z',
  started_at: null,
  completed_at: null,
  ...over,
})
const ok = (route: Route, data: unknown) => route.fulfill({ json: { success: true, message: 'ok', data, error: null } })

async function clean(page: Page, label: string) {
  await page.waitForTimeout(450) // page-enter fade (300ms) must finish, or axe samples half-transparent colours
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`), label).toEqual([])
}

test.beforeEach(async ({ context }) => signIn(context, await register(context)))

for (const theme of ['light', 'dark'] as const) {
  for (const width of [375, 1280]) {
    test(`transient states are accessible (${width}px ${theme})`, async ({ page }) => {
      await setTheme(page, theme)
      await page.setViewportSize({ width, height: 900 })
      const items = [
        doc({ id: '00000000-0000-4000-8000-000000000001', original_filename: 'waiting.pdf' }),
        doc({ id: '00000000-0000-4000-8000-000000000002', original_filename: 'reading.png', status: 'PROCESSING', progress: 45, stage: 'Running OCR' }),
        doc({ id: '00000000-0000-4000-8000-000000000003', original_filename: 'broken.pdf', status: 'FAILED', progress: 30, stage: 'Failed', error_code: 'processing_failed' }),
      ]

      const invoice = {
        id: '00000000-0000-4000-8000-0000000000aa', status: 'NEEDS_REVIEW', stage: null, error_message: null, filename: 'acme.pdf', vendor_id: null, vendor_name: 'Acme Traders',
        vendor_gstin: null, invoice_number: 'INV-1', invoice_date: '2026-12-01', due_date: null, currency: 'INR', total: '123456.00', extraction_source: 'RULES', fallback_reason: 'no_api_key',
        errors_open: 1, warnings_open: 2, has_thumbnail: false, created_at: '2026-12-05T08:00:00Z', updated_at: '2026-12-05T08:00:00Z',
      }
      await page.route('**/api/documents?*', (route) => ok(route, { items, next_cursor: null }))
      // loading skeleton
      await page.route('**/api/invoices?*', async (route) => {
        await new Promise((r) => setTimeout(r, 1500))
        await ok(route, { items: [invoice], next_cursor: 'more' })
      })
      await page.goto('/invoices')
      await expect(page.getByRole('status', { name: 'Loading invoices' })).toBeVisible()
      await clean(page, 'skeleton')

      // in-progress rows + Load more
      await expect(page.getByRole('progressbar', { name: /Running OCR reading.png/ })).toHaveAttribute('aria-valuenow', '45')
      await expect(page.getByText('₹1,23,456.00')).toBeVisible()
      await expect(page.getByText('3 open issues')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Load more' })).toBeVisible()
      await clean(page, 'progress list')
      if (width === 375) await page.screenshot({ path: `e2e/shots/progress-${width}-${theme}.png`, fullPage: true })

      // delete confirmation dialog
      await page.getByRole('button', { name: 'Delete waiting.pdf' }).click()
      await expect(page.getByRole('dialog')).toBeVisible()
      await clean(page, 'delete dialog')
      await page.keyboard.press('Escape')

      // filtered-empty state
      await page.unroute('**/api/invoices?*')
      await page.route('**/api/invoices?*', (route) => ok(route, { items: [], next_cursor: null }))
      await page.getByLabel(/Search invoices/).fill('zzz')
      await expect(page.getByText('No matching invoices')).toBeVisible()
      await clean(page, 'filtered empty')

      // error state
      await page.unroute('**/api/invoices?*')
      await page.route('**/api/invoices?*', (route) => route.fulfill({ status: 500, json: { success: false, message: 'Something went wrong on our side.', data: null, error: { code: 'internal_error', details: null } } }))
      await page.getByLabel(/Search invoices/).fill('yyy')
      await expect(page.getByRole('alert').filter({ hasText: 'couldn’t load your invoices' })).toBeVisible({ timeout: 15_000 })
      await clean(page, 'error state')
    })

    test(`detail in progress and empty list (${width}px ${theme})`, async ({ page }) => {
      await setTheme(page, theme)
      await page.setViewportSize({ width, height: 900 })
      await page.goto('/invoices')
      await expect(page.getByText('No invoices yet')).toBeVisible()
      await clean(page, 'empty list')
      await expect(page.getByLabel('Take a photo of an invoice')).toHaveAttribute('capture', 'environment')

      const id = '00000000-0000-4000-8000-0000000000aa'
      await page.route(`**/api/documents/${id}`, (route) => ok(route, { ...doc({ id, original_filename: 'big-scan.pdf', status: 'PROCESSING', progress: 60, stage: 'Creating previews' }), pages: [] }))
      await page.goto(`/invoices/${id}`)
      await expect(page.getByRole('progressbar', { name: /Creating previews/ })).toHaveAttribute('aria-valuenow', '60')
      await clean(page, 'detail in progress')

      await page.route(`**/api/documents/${id}`, (route) => route.fulfill({ status: 404, json: { success: false, message: 'Document not found.', data: null, error: { code: 'not_found', details: null } } }))
      await page.goto(`/invoices/${id}`)
      await expect(page.getByRole('heading', { name: 'Invoice not found' })).toBeVisible()
      await clean(page, 'detail not found')
    })
  }
}

test('drag and drop uploads a file', async ({ page }) => {
  await page.goto('/invoices')
  const buffer = (await import('node:fs')).readFileSync(sample('digital.pdf'))
  const data = await page.evaluateHandle((b: number[]) => {
    const dt = new DataTransfer()
    dt.items.add(new File([new Uint8Array(b)], 'dropped.pdf', { type: 'application/pdf' }))
    return dt
  }, [...buffer])
  await page.getByText('Drag invoices here').dispatchEvent('dragenter', { dataTransfer: data })
  await expect(page.getByText('Drop to upload')).toBeVisible()
  await page.getByText('Drop to upload').dispatchEvent('drop', { dataTransfer: data })
  await expect(page.getByRole('listitem').filter({ hasText: 'dropped.pdf' }).first()).toBeVisible({ timeout: 15_000 })
})
