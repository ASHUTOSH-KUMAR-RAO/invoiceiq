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

  // Live progress: files are read, then fields are extracted, without any manual refresh.
  const list = page.getByRole('region', { name: 'Invoices' })
  await expect(list.getByRole('listitem').filter({ hasText: /Needs review|Ready for approval/ })).toHaveCount(4, { timeout: 120_000 })
  expect(streams.length).toBeGreaterThan(0)

  // Same bytes again: warned, linked, nothing new processed.
  await page.getByLabel('Choose invoice files').setInputFiles(sample('digital.pdf'))
  await expect(page.getByText('Already uploaded')).toBeVisible()
  await expect(list.getByRole('listitem').filter({ hasText: 'digital.pdf' })).toHaveCount(1) // still only one invoice
  await page.screenshot({ path: 'e2e/shots/invoices-list.png', fullPage: true })

  // Search
  await page.getByLabel(/Search invoices/).fill('scan.png')
  await expect(list.getByRole('listitem').filter({ hasText: 'scan.png' })).toHaveCount(1)
  await expect(list.getByRole('listitem').filter({ hasText: 'digital.pdf' })).toHaveCount(0)
  await page.getByLabel(/Search invoices/).fill('')

  // The digital PDF opens in the review screen, with its extracted invoice number
  await list.getByRole('listitem').filter({ hasText: 'digital.pdf' }).getByRole('link').first().click()
  await expect(page.getByRole('img', { name: 'Invoice page 1' })).toBeVisible()
  await expect(page.locator('#f-invoice_number')).toHaveValue('INV-2026-0042')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download original' }).click()
  expect((await download).suggestedFilename()).toBe('digital.pdf')

  // The scan went through Tesseract and still produces a review screen
  await page.goto('/invoices')
  await page.getByRole('region', { name: 'Invoices' }).getByRole('listitem').filter({ hasText: 'scan.png' }).getByRole('link').first().click()
  await expect(page.getByRole('img', { name: 'Invoice page 1' })).toBeVisible()
})
