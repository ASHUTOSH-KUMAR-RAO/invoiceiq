import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { savedCreds, setTheme, signIn } from './helpers'

const WIDTHS = [375, 768, 1280, 1536]
const THEMES = ['light', 'dark'] as const

async function firstLink(page: Page, status: 'Text ready') {
  await page.goto('/invoices')
  const row = page.getByRole('listitem').filter({ hasText: status }).first()
  await expect(row).toBeVisible()
  return (await row.getByRole('link').first().getAttribute('href')) as string
}

test('a11y + no horizontal overflow on every new page, 4 widths x 2 themes', async ({ page, context }) => {
  test.setTimeout(600_000)
  await signIn(context, savedCreds())
  const done = await firstLink(page, 'Text ready')
  const failed = '/invoices/00000000-0000-4000-8000-0000000000ff'
  await page.route(`**/api/documents/${failed.split('/').pop()}`, (route) =>
    route.fulfill({
      json: {
        success: true,
        message: 'ok',
        error: null,
        data: {
          id: failed.split('/').pop(), original_filename: 'broken-scan.pdf', content_type: 'application/pdf', size_bytes: 90_000, page_count: 3,
          status: 'FAILED', progress: 40, stage: 'Failed', error_code: 'ocr_timeout', error_message: null, ocr_engine: null, ocr_confidence: null,
          has_thumbnail: false, uploaded_by: { id: 'u', name: 'Priya Nair' }, created_at: '2026-12-05T08:00:00Z', started_at: null, completed_at: null, pages: [],
        },
      },
    }),
  )
  const pages = [
    { name: 'dashboard', url: '/dashboard', ready: () => page.getByText('Recent documents').waitFor() },
    { name: 'invoices', url: '/invoices', ready: () => page.getByRole('link', { name: 'scan.png' }).first().waitFor() },
    { name: 'detail', url: done, ready: () => page.getByRole('img', { name: 'Invoice page 1' }).waitFor() },
    { name: 'detail-failed', url: failed, ready: () => page.getByText('We couldn’t read this file').waitFor() },
  ]
  const shots = new Set(['dashboard-1280-dark', 'invoices-1280-light', 'invoices-375-dark', 'detail-1280-light', 'detail-375-light', 'detail-failed-768-light'])
  for (const theme of THEMES) {
    await setTheme(page, theme)
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 })
      for (const p of pages) {
        await page.goto(p.url)
        await p.ready()
        if (p.name === 'detail') await page.getByRole('button', { name: 'Word boxes' }).click() // overlay on while scanning
        await page.waitForTimeout(500) // let entrance motion settle
        const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
        expect(result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`), `${p.name} ${width}px ${theme}`).toEqual([])
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
        expect(overflow, `horizontal overflow on ${p.name} ${width}px ${theme}`).toBeLessThanOrEqual(0)
        const key = `${p.name}-${width}-${theme}`
        if (shots.has(key)) await page.screenshot({ path: `e2e/shots/${key}.png`, fullPage: p.name !== 'detail' })
      }
    }
  }
})
