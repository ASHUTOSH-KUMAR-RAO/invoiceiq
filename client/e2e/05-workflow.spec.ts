import { expect, test, type Page } from '@playwright/test'
import { authHeaders, joinAs, register, signIn, uploadOne } from './helpers'

async function open(page: Page, id: string) {
  await page.goto(`/invoices/${id}`)
  await expect(page.locator('#f-total')).toBeVisible()
}

test('upload, review, submit, approve in bulk, pay: with the right people and live notifications', async ({ browser }) => {
  test.setTimeout(300_000)
  const adminCtx = await browser.newContext()
  const adminCreds = await register(adminCtx)
  await signIn(adminCtx, adminCreds)
  const admin = { context: adminCtx, creds: adminCreds, headers: await authHeaders(adminCtx, adminCreds) }
  const uploader = await joinAs(browser, admin, 'UPLOADER', 'Uma Uploader')
  const approver = await joinAs(browser, admin, 'APPROVER', 'Arun Approver')
  const id = await uploadOne(uploader, 'inv-clean.pdf')

  // The approver reviews it, then submits it for approval
  const ap = await approver.context.newPage()
  await ap.setViewportSize({ width: 1280, height: 900 })
  await open(ap, id)
  const wf = ap.getByRole('region', { name: 'Approval' })
  await ap.getByRole('button', { name: 'Mark as reviewed' }).click()
  await expect(ap.getByRole('button', { name: 'Reviewed' })).toBeDisabled()
  await wf.getByRole('button', { name: 'Submit for approval' }).click()
  await ap.getByRole('dialog').getByRole('button', { name: 'Submit', exact: true }).click()
  await expect(wf.getByText('Pending approval')).toBeVisible()
  await expect(wf.getByText('0 of 1 approval')).toBeVisible()
  // Separation of duties: the reviewer can't approve, and is told why
  await expect(wf.getByRole('button', { name: 'Approve' })).toBeDisabled()
  await expect(wf.getByText('You reviewed this invoice, so someone else has to approve it.').first()).toBeVisible()
  await expect(ap.locator('#f-total')).toBeDisabled() // fields are locked while pending
  await ap.screenshot({ path: 'e2e/shots/wf-pending-1280.png' })

  // The admin is notified live, finds it in the inbox, and approves in bulk
  const ad = await adminCtx.newPage()
  await ad.setViewportSize({ width: 1280, height: 900 })
  await ad.goto('/dashboard')
  await expect(ad.getByRole('button', { name: /Notifications, \d+ unread/ })).toBeVisible({ timeout: 20_000 })
  await ad.goto('/approvals')
  const row = ad.getByRole('listitem').filter({ hasText: 'INV-2026-0042' })
  await expect(row).toBeVisible()
  await row.getByRole('button', { name: /Preview/ }).click()
  await expect(ad.getByRole('dialog').getByText('0 of 1 approvals')).toBeVisible()
  await ad.screenshot({ path: 'e2e/shots/approvals-drawer-1280.png' })
  await ad.getByRole('button', { name: 'Close preview' }).click()
  await ad.getByRole('checkbox', { name: /Select Sharma Hardware/ }).check()
  await ad.getByRole('button', { name: /Approve 1 selected/ }).click()
  await expect(ad.getByText('Nothing is waiting for you')).toBeVisible()

  // Paid, with details, then the history shows everyone
  await open(ad, id)
  const adWf = ad.getByRole('region', { name: 'Approval' })
  await expect(adWf.getByText('Approved', { exact: true }).first()).toBeVisible()
  await adWf.getByRole('button', { name: 'Mark as paid' }).click()
  const dlg = ad.getByRole('dialog')
  await dlg.getByRole('button', { name: 'Mark as paid' }).click()
  await expect(dlg.getByText('Enter the payment reference')).toBeVisible()
  await dlg.getByLabel('Method').selectOption('UPI')
  await dlg.getByLabel('Reference number').fill('UPI-778899')
  await dlg.getByRole('button', { name: 'Mark as paid' }).click()
  await expect(adWf.getByText('UPI-778899')).toBeVisible()
  for (const text of ['Marked as reviewed', 'Submitted for approval', 'Marked as paid']) await expect(adWf.getByRole('list', { name: 'History' }).getByText(text).first()).toBeVisible()
  await ad.screenshot({ path: 'e2e/shots/wf-paid-1280.png' })

  // Comments: mention with the keyboard, live for the other person, who gets a notification
  const live = await approver.context.newPage()
  await open(live, id)
  await ad.getByRole('combobox', { name: 'Add a comment' }).fill('Paid today, thanks @Arun')
  await expect(ad.getByRole('option', { name: /Arun Approver/ })).toBeVisible()
  await ad.keyboard.press('Enter')
  await expect(ad.getByRole('combobox', { name: 'Add a comment' })).toHaveValue(/@Arun Approver $/)
  await ad.getByRole('button', { name: 'Comment', exact: true }).click()
  await expect(live.getByText('Paid today, thanks')).toBeVisible({ timeout: 15_000 }) // arrived without a refresh
  await expect(live.getByRole('button', { name: 'Notifications, 3 unread' })).toBeVisible({ timeout: 15_000 })
  await live.getByRole('button', { name: /Notifications/ }).click()
  await expect(live.getByRole('button', { name: /mentioned you/ })).toBeVisible()
  await live.screenshot({ path: 'e2e/shots/bell-375.png' })
  await ad.screenshot({ path: 'e2e/shots/comments-1280.png', fullPage: true })
})

test('reject needs a reason; fixing the invoice sends it back to review', async ({ browser }) => {
  test.setTimeout(240_000)
  const adminCtx = await browser.newContext()
  const adminCreds = await register(adminCtx)
  await signIn(adminCtx, adminCreds)
  const admin = { context: adminCtx, creds: adminCreds, headers: await authHeaders(adminCtx, adminCreds) }
  const approver = await joinAs(browser, admin, 'APPROVER', 'Arun Approver')
  const id = await uploadOne(admin, 'inv-clean.pdf')
  const ap = await approver.context.newPage()
  await open(ap, id)
  await ap.getByRole('button', { name: 'Mark as reviewed' }).click()
  await expect(ap.getByRole('button', { name: 'Reviewed' })).toBeDisabled()
  const wf = ap.getByRole('region', { name: 'Approval' })
  await wf.getByRole('button', { name: 'Submit for approval' }).click()
  await ap.getByRole('dialog').getByRole('button', { name: 'Submit', exact: true }).click()
  await expect(wf.getByText('Pending approval')).toBeVisible()

  const ad = await adminCtx.newPage()
  await ad.setViewportSize({ width: 375, height: 800 })
  await open(ad, id)
  const adWf = ad.getByRole('region', { name: 'Approval' })
  await adWf.getByRole('button', { name: 'Reject' }).click()
  await ad.getByRole('dialog').getByRole('button', { name: 'Reject' }).click()
  await expect(ad.getByRole('dialog').getByText('Give a reason')).toBeVisible()
  await ad.getByRole('dialog').getByLabel('Reason for rejecting').fill('GSTIN does not match the PO')
  await ad.getByRole('dialog').getByRole('button', { name: 'Reject' }).click()
  await expect(adWf.getByText('Rejected', { exact: true }).first()).toBeVisible()
  await ad.screenshot({ path: 'e2e/shots/wf-rejected-375.png' })

  // Editing a rejected invoice reopens it for review
  await ad.locator('#f-invoice_number').fill('INV-2026-0042-R')
  await expect(adWf.getByText('Needs review').first()).toBeVisible({ timeout: 15_000 })
})

test('vendors, settings and the audit log', async ({ browser }) => {
  test.setTimeout(240_000)
  const adminCtx = await browser.newContext()
  const adminCreds = await register(adminCtx)
  await signIn(adminCtx, adminCreds)
  const admin = { context: adminCtx, creds: adminCreds, headers: await authHeaders(adminCtx, adminCreds) }
  await uploadOne(admin, 'inv-clean.pdf')
  const page = await adminCtx.newPage()
  await page.setViewportSize({ width: 1280, height: 900 })

  await page.goto('/vendors')
  await page.getByRole('link', { name: 'Sharma Hardware Pvt Ltd' }).click()
  await expect(page.getByRole('heading', { name: 'Sharma Hardware Pvt Ltd' })).toBeVisible()
  await page.getByRole('button', { name: 'Edit' }).click()
  await page.getByLabel('Payment terms (days)').fill('45')
  await page.getByLabel('Contact email').fill('accounts@sharma.example')
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('45 days')).toBeVisible()
  await page.screenshot({ path: 'e2e/shots/vendor-1280.png' })

  await page.goto('/settings')
  const rules = page.getByRole('region', { name: 'Approval rules' })
  await rules.getByLabel('Up to (₹)').first().fill('75000')
  await rules.getByRole('button', { name: 'Save rules' }).click()
  await expect(page.getByText('Approval rules saved').first()).toBeVisible()
  await rules.getByLabel('Up to (₹)').first().fill('0')
  await rules.getByRole('button', { name: 'Save rules' }).click()
  await expect(rules.getByRole('alert')).toContainText('above ₹0')
  await page.screenshot({ path: 'e2e/shots/settings-1280.png' })

  await page.goto('/audit')
  await expect(page.getByText('updated the approval rules')).toBeVisible()
  await expect(page.getByText('updated vendor')).toBeVisible()
  await page.getByLabel('What').selectOption('settings.')
  await expect(page.getByText('updated vendor')).toHaveCount(0)
  await expect(page.getByRole('region', { name: /Changes made by/ }).first()).toBeVisible()
  await page.screenshot({ path: 'e2e/shots/audit-1280.png' })
})
