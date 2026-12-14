import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { register, setTheme, signIn } from './helpers'

// Public site: landing, security, privacy, terms, 404. Needs the API on :8000 (demo tests also need
// `npm run seed:demo` and DEMO_LOGIN_ENABLED=true) and Vite on :5173, or E2E_BASE_URL pointing at `npm run serve`.
const WIDTHS = [375, 768, 1280, 1536]
const THEMES = ['light', 'dark'] as const
const PAGES = ['/', '/security', '/privacy', '/terms', '/does-not-exist']
const SHOTS = new Set(['landing-1280-light', 'landing-1280-dark', 'landing-375-light', 'landing-375-dark', 'menu-375-light', 'landing-768-light'])

async function clean(page: Page, label: string) {
  await page.waitForTimeout(500)
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`), label).toEqual([])
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(overflow, `horizontal overflow: ${label}`).toBeLessThanOrEqual(0)
}

test('public pages and states: axe + overflow, 4 widths x 2 themes', async ({ browser }) => {
  test.setTimeout(1_200_000)
  const page = await (await browser.newContext()).newPage()
  for (const theme of THEMES) {
    await setTheme(page, theme)
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 })
      const at = `${width}px ${theme}`
      for (const path of PAGES) {
        await page.goto(path)
        await expect(page.locator('h1').first()).toBeVisible()
        await clean(page, `${path} ${at}`)
        // the footer holds the credit and the theme switch, nothing else
        const footer = page.locator('footer')
        await expect(footer).toHaveText('Made by Avishka')
        await expect(footer.getByRole('radio')).toHaveCount(3)
        await expect(footer.getByRole('link')).toHaveCount(0)
      }

      // landing: every state worth checking
      await page.goto('/')
      await page.locator('#reading').scrollIntoViewIfNeeded() // reading starts when it is on screen
      await expect(page.getByRole('status').filter({ hasText: /Reading \d+%/ })).toBeVisible()
      await page.waitForTimeout(1200) // mid-reading
      await clean(page, `landing mid-reading ${at}`)
      await expect(page.getByText('Pending', { exact: true })).toBeVisible({ timeout: 15_000 })
      await clean(page, `landing reading done ${at}`)
      if (SHOTS.has(`landing-${width}-${theme}`)) {
        await page.evaluate(() => scrollTo(0, 0))
        await page.screenshot({ path: `e2e/shots/p7-landing-${width}-${theme}.png`, fullPage: true })
      }
      await page.getByRole('button', { name: 'Replay the invoice reading' }).click()
      await page.getByText('Which files can I upload?').click()
      await page.getByText('Is InvoiceIQ production software?').click()
      await clean(page, `faq open ${at}`)
      await page.getByText('Which files can I upload?').click() // single-open accordion: the first one closed again

      if (width < 1024) {
        await page.evaluate(() => scrollTo(0, 0))
        await page.getByRole('button', { name: 'Open menu' }).click()
        await expect(page.locator('#site-menu')).toBeVisible()
        await clean(page, `menu open ${at}`)
        if (SHOTS.has(`menu-${width}-${theme}`)) await page.screenshot({ path: `e2e/shots/p7-menu-${width}-${theme}.png` })
        await page.keyboard.press('Escape')
        await expect(page.locator('#site-menu')).toBeHidden()
      }

      // demo failing: the message explains it and offers another way in
      await page.route('**/api/auth/demo-login', (r) => r.fulfill({ status: 404, json: { success: false, message: "The demo isn't set up on this server yet. You can still create an account.", data: null, error: { code: 'demo_unavailable', details: null } } }))
      await page.goto('/')
      await page.getByRole('button', { name: 'Try the demo' }).first().click()
      await expect(page.getByRole('alert')).toContainText("isn't set up")
      await clean(page, `demo unavailable ${at}`)
      await page.unroute('**/api/auth/demo-login')
    }
  }
})

test('mobile menu: solid full-height panel, Escape, link and resize close it', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 })
  await page.goto('/')
  const open = page.getByRole('button', { name: 'Open menu' })
  const panel = page.locator('#site-menu')
  await open.click()
  await expect(panel).toBeVisible()
  const box = (await panel.boundingBox())!
  expect(box.height, 'panel fills the screen under the bar').toBeGreaterThan(700 - 64 - 2)
  expect(await panel.evaluate((e) => getComputedStyle(e).backgroundColor), 'opaque background').not.toMatch(/rgba\(.*, 0\)|transparent/)
  expect(await page.locator('#main').evaluate((e) => e.hasAttribute('inert')), 'page behind is inert').toBe(true)
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
  await expect(open).toBeFocused()
  expect(await page.locator('#main').evaluate((e) => e.hasAttribute('inert'))).toBe(false)

  await open.click()
  await page.locator('#site-menu').getByRole('link', { name: 'FAQ' }).click()
  await expect(panel).toBeHidden()
  await expect.poll(() => page.evaluate(() => location.hash)).toBe('#faq')

  await open.click()
  await page.setViewportSize({ width: 1100, height: 700 })
  await expect(panel).toBeHidden()

  // a different page: the menu starts closed and its links work
  await page.setViewportSize({ width: 375, height: 700 })
  await page.goto('/privacy')
  await expect(page.locator('#site-menu')).toBeHidden()
  await page.getByRole('button', { name: 'Open menu' }).click()
  await page.locator('#site-menu').getByRole('link', { name: 'How it works' }).click()
  await expect(page).toHaveURL(/\/#how$/)
})

test('demo: one click signs in as the demo admin, and nothing secret ships in the bundle', async ({ page }) => {
  const scripts: string[] = []
  page.on('response', async (r) => {
    if (r.request().resourceType() === 'script') scripts.push(await r.text().catch(() => ''))
  })
  await page.goto('/')
  await page.waitForLoadState('networkidle')
  const all = scripts.join('\n') + (await page.content())
  expect(all).not.toContain('DemoPass')
  expect(all).not.toContain('demo-admin@invoiceiq.demo')

  await page.getByRole('button', { name: 'Try the demo' }).first().click()
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 20_000 })
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/Good (morning|afternoon|evening), Meera/)
  await expect(page.getByText('Demo Traders Pvt Ltd').first()).toBeVisible()
  // back on the landing page the secondary action is now the dashboard
  await page.goto('/')
  await expect(page.getByRole('link', { name: 'Open dashboard' }).first()).toBeVisible()
})

test('first run: a new organisation sees the onboarding hint, and it is accessible on every width', async ({ browser }) => {
  test.setTimeout(300_000)
  const ctx = await browser.newContext()
  await signIn(ctx, await register(ctx))
  const page = await ctx.newPage()
  for (const theme of THEMES) {
    await setTheme(page, theme)
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto('/dashboard')
      await expect(page.getByRole('heading', { name: 'Start with one invoice' })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Upload your first invoice' })).toBeVisible()
      await page.waitForTimeout(1300)
      await clean(page, `onboarding ${width}px ${theme}`)
      if (width === 1280 && theme === 'light') await page.screenshot({ path: 'e2e/shots/p7-onboarding-1280-light.png', fullPage: true })
    }
  }
})
