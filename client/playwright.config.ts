import { defineConfig } from '@playwright/test'

// Needs the API (with Tesseract) on :8000 and the Vite dev server on :5173. See docs/phase3.md.
export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  timeout: 120_000,
  // Failing requests are retried twice with backoff (about 3 s) before an error state shows.
  expect: { timeout: 15_000 },
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5173',
    // Progress and list motion must stay visible for people who prefer reduced motion.
    reducedMotion: 'reduce',
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
})
