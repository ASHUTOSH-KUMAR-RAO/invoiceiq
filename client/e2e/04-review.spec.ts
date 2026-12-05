import { expect, test, type Page } from '@playwright/test'
import { register, sample, signIn } from './helpers'

const INVOICES = ['inv-clean.pdf', 'inv-bad.pdf', 'inv-dup.pdf', 'inv-inter.pdf']

async function openByNumber(page: Page, number: string) {
  await page.goto('/invoices')
  await page.getByRole('link', { name: /Sharma Hardware|Bengaluru/ }).first().waitFor()
  await page.getByLabel(/Search invoices/).fill(number)
  await page.getByRole('listitem').filter({ hasText: number }).first().getByRole('link').first().click()
  await expect(page.getByRole('region', { name: /Page 1 of the invoice/ })).toBeVisible()
}

test('upload, extract, review, fix, duplicate, guard', async ({ page, context }) => {
  test.setTimeout(300_000)
  await signIn(context, await register(context))
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/invoices')
  await expect(page.getByText('No invoices yet')).toBeVisible()

  await page.getByLabel('Choose invoice files').setInputFiles(INVOICES.map(sample))
  // Live: documents are read, then fields extracted and validated, with no refresh.
  const list = page.getByRole('region', { name: 'Invoices' })
  await expect(list.getByRole('listitem').filter({ hasText: /Needs review|Ready for approval/ })).toHaveCount(4, { timeout: 120_000 })
  await expect(list.getByText('₹2,419.00').first()).toBeVisible()
  await expect(page.getByRole('note').filter({ hasText: /rules/ }).first()).toBeVisible() // fallback hint (no GROQ key)
  await page.screenshot({ path: 'e2e/shots/invoices-list.png', fullPage: true })

  // Filters
  await page.getByRole('button', { name: 'Needs review', exact: true }).click()
  await expect(list.getByRole('listitem').filter({ hasText: 'Ready for approval' })).toHaveCount(0)
  await page.getByRole('button', { name: 'All', exact: true }).click()
  await page.getByLabel(/Search invoices/).fill('nothing-matches-this')
  await expect(page.getByText('No matching invoices')).toBeVisible()
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await page.getByText('More filters').click()
  await page.getByLabel('Min ₹').fill('100000')
  await expect(page.getByText('No matching invoices')).toBeVisible()
  await page.getByRole('button', { name: 'Clear filters' }).click()

  // The bad-total invoice: errors block "Mark as reviewed"
  await openByNumber(page, 'INV-2026-0099')
  const reviewed = page.getByRole('button', { name: 'Mark as reviewed' })
  await expect(reviewed).toBeDisabled()
  await expect(page.getByText(/Fix \d+ errors? first/)).toBeVisible()
  const issues = page.getByRole('region', { name: 'Validation' })
  await expect(issues.getByText(/the total is ₹2,500.00/)).toBeVisible()
  await expect(page.getByText('Read by rules')).toBeVisible()
  await page.screenshot({ path: 'e2e/shots/review-1280.png' })

  // "Go to field" focuses the input and highlights its box on the page
  await issues.getByRole('button', { name: /Go to Total/ }).click()
  const total = page.locator('#f-total')
  await expect(total).toBeFocused()
  await expect(page.locator('[data-field-box="total"]')).toHaveAttribute('data-active', 'true')
  // clicking a highlight focuses its field
  await page.locator('[data-field-box="invoice_number"]').click()
  await expect(page.locator('#f-invoice_number')).toBeFocused()
  await expect(page.getByText(/Check this|High confidence|Medium confidence/).first()).toBeVisible()

  // Keyboard: Alt+Down moves to the next field, "?" opens the help
  await page.keyboard.press('Alt+ArrowDown')
  await expect(page.locator('#f-invoice_date')).toBeFocused()
  await page.locator('#f-invoice_number').focus()
  await page.keyboard.press('Escape')
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('?')
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible()
  await page.keyboard.press('Escape')

  // Fix the total: live re-validation clears the error and enables review
  await total.fill('2419.00')
  await expect(page.getByText('Saving…').or(page.getByText('All changes saved'))).toBeVisible()
  await expect(issues.getByText(/the total is ₹2,500.00/)).toHaveCount(0, { timeout: 15_000 })
  await expect(page.getByText('All changes saved')).toBeVisible()
  await expect(total).toHaveValue('2,419.00') // Indian grouping after save
  await expect(reviewed).toBeEnabled()
  await reviewed.click()
  await expect(page.getByRole('button', { name: 'Reviewed' })).toBeDisabled()
  await expect(page.getByText(/Reviewed \d{2} \w{3} \d{4}/)).toBeVisible()

  // Line items: editing quantity recalculates the amount, subtotal and total
  const qty = page.getByLabel('Qty, line 1')
  await qty.fill('101')
  await expect(page.getByLabel('Amount (₹), line 1')).toHaveValue('1,262.50')
  await expect(page.locator('#f-subtotal')).toHaveValue('2,062.50')
  await page.getByRole('button', { name: 'Add line' }).click()
  await expect(page.getByLabel('Description, line 3')).toBeFocused()
  await page.getByRole('button', { name: 'Remove line 3' }).click()
  await expect(page.getByLabel('Description, line 3')).toHaveCount(0)
  await expect(page.getByText('Saving…').or(page.getByText('Unsaved changes')).or(page.getByText('All changes saved'))).toBeVisible()
  await expect(page.getByText('All changes saved')).toBeVisible({ timeout: 15_000 })

  // Unsaved changes guard: navigating away mid-edit asks first
  await page.locator('#f-buyer_name').fill('Changed Buyer Pvt Ltd')
  await page.getByRole('link', { name: 'Invoices', exact: true }).first().click()
  await expect(page.getByRole('dialog', { name: 'Leave with unsaved changes?' })).toBeVisible()
  await page.getByRole('button', { name: 'Stay here' }).click()
  await expect(page.locator('#f-buyer_name')).toHaveValue('Changed Buyer Pvt Ltd')
  await page.locator('#f-buyer_name').fill('')
  await expect(page.getByText('All changes saved')).toBeVisible({ timeout: 15_000 })

  // Duplicate: same vendor + number as inv-clean, so ERROR with a link to the other invoice
  await openByNumber(page, 'INV-2026-0042')
  const dups = await page.getByRole('alert').filter({ hasText: /Duplicate invoice|Possible duplicate/ }).count()
  if (dups === 0) {
    // first visit landed on the original; open the copy instead
    await page.goto('/invoices')
    await page.getByRole('listitem').filter({ hasText: 'inv-dup.pdf' }).getByRole('link').first().click()
  }
  const banner = page.getByRole('alert').filter({ hasText: /Duplicate invoice/ })
  await expect(banner).toBeVisible()
  await page.screenshot({ path: 'e2e/shots/review-duplicate.png' })
  await banner.getByRole('link', { name: 'Open the other invoice' }).click()
  await expect(page.getByRole('region', { name: /Page 1 of the invoice/ })).toBeVisible()

  // Re-extract asks for confirmation, then shows progress and returns
  await page.getByRole('button', { name: 'Re-extract' }).click()
  await page.getByRole('button', { name: 'Extract again' }).click()
  await expect(page.getByRole('heading', { name: /Extracting fields|Validating|Ready for approval/ }).or(page.locator('#f-invoice_number'))).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('#f-invoice_number')).toBeVisible({ timeout: 60_000 })

  // Dashboard counts
  await page.goto('/dashboard')
  await expect(page.getByRole('link', { name: /Needs review/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /Ready for approval/ })).toBeVisible()
})

test('mobile: Document and Details tabs share the same linking', async ({ page, context }) => {
  test.setTimeout(240_000)
  await signIn(context, await register(context))
  await page.setViewportSize({ width: 375, height: 800 })
  await page.goto('/invoices')
  await page.getByLabel('Choose invoice files').setInputFiles(sample('inv-bad.pdf'))
  await expect(page.getByRole('listitem').filter({ hasText: 'Needs review' })).toHaveCount(1, { timeout: 120_000 })
  await page.getByRole('listitem').filter({ hasText: 'Needs review' }).getByRole('link').first().click()
  await expect(page.getByRole('tab', { name: 'Details', selected: true })).toBeVisible()
  await page.getByRole('button', { name: 'Show on document' }).first().click()
  await expect(page.getByRole('tab', { name: 'Document', selected: true })).toBeVisible()
  await expect(page.getByRole('region', { name: /Page 1 of the invoice/ })).toBeVisible()
  await page.screenshot({ path: 'e2e/shots/review-375-document.png' })
  await page.locator('[data-field-box="total"]').click()
  await expect(page.getByRole('tab', { name: 'Details', selected: true })).toBeVisible()
  await expect(page.locator('#f-total')).toBeFocused()
  await page.screenshot({ path: 'e2e/shots/review-375-details.png' })
})
