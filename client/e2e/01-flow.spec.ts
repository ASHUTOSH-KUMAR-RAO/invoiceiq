import { expect, test } from '@playwright/test'
import { register, sample, signIn } from './helpers'

test('upload, validate, read and inspect invoices', async ({ page, context }) => {
  await signIn(context, await register(context))
  const streams: string[] = []
  page.on('request', (r) => r.url().includes('/documents/stream') && streams.push(r.url()))

  await page.goto('/invoices')
  await expect(page.getByRole('heading', { name: 'Invoices', level: 1 })).toBeVisible()
  await expect(page.getByText('No invoices yet')).toBeVisible()

  // A mix of good and bad files: each gets its own friendly result.
  await page.getByLabel('Choose invoice files').setInputFiles([sample('digital.pdf'), sample('scan.png'), sample('tilted.png'), sample('mixed.pdf'), sample('notes.txt'), sample('locked.pdf')])
  await expect(page.getByText('Only PDF, JPG, PNG or WEBP files can be uploaded.')).toBeVisible()
  await expect(page.getByText('This PDF is password-protected. Remove the password, then upload it again.')).toBeVisible()
  await page.screenshot({ path: 'e2e/shots/upload-errors.png', fullPage: false })

  // Live progress: both valid files end up read without any manual refresh.
  const docs = page.getByRole('region', { name: 'Documents' })
  await expect(docs.getByRole('listitem').filter({ hasText: 'Text ready' })).toHaveCount(4, { timeout: 90_000 })
  expect(streams.length).toBeGreaterThan(0)

  // Same bytes again: warned, linked, nothing new processed.
  await page.getByLabel('Choose invoice files').setInputFiles(sample('digital.pdf'))
  await expect(page.getByText('Already uploaded')).toBeVisible()
  await expect(docs.getByRole('link', { name: 'digital.pdf' })).toHaveCount(1) // still only one document
  await page.screenshot({ path: 'e2e/shots/invoices-list.png', fullPage: true })

  // Search + filter
  await page.getByLabel('Search by filename').fill('scan')
  await expect(docs.getByRole('link', { name: 'scan.png' })).toBeVisible()
  await expect(docs.getByRole('link', { name: 'digital.pdf' })).toHaveCount(0)
  await page.getByLabel('Search by filename').fill('')

  // Detail: digital PDF uses the text layer
  await docs.getByRole('link', { name: 'digital.pdf' }).click()
  await expect(page.getByRole('heading', { name: 'digital.pdf', level: 1 })).toBeVisible()
  await expect(page.getByText('Digital PDF text').first()).toBeVisible()
  await expect(page.getByText('100%').first()).toBeVisible()
  await expect(page.getByRole('img', { name: 'Invoice page 1' })).toBeVisible()
  await expect(page.getByLabel('Extracted text, page 1')).toContainText('INV-2026-0042')
  await page.getByRole('button', { name: 'Word boxes' }).click()
  await expect(page.getByRole('button', { name: 'Word boxes' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('span[title*="TAX"]').first()).toBeVisible()
  await page.getByRole('button', { name: 'Zoom in' }).click()
  await expect(page.getByText('150%')).toBeVisible()
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(page.getByLabel('Extracted text, page 2')).toContainText('page 2')
  await expect(page.getByRole('img', { name: 'Invoice page 2' })).toBeVisible()
  await page.screenshot({ path: 'e2e/shots/detail-boxes.png' })
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download original' }).click()
  expect((await download).suggestedFilename()).toBe('digital.pdf')

  // Detail: the scan went through Tesseract
  await page.goto('/invoices')
  await page.getByRole('region', { name: 'Documents' }).getByRole('link', { name: 'scan.png' }).click()
  await expect(page.getByText('Tesseract OCR').first()).toBeVisible()
  await expect(page.getByLabel('Extracted text, page 1')).toContainText(/invoice/i)
})
