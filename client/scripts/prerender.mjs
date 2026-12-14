// Turns the public pages into static HTML after `vite build`, then removes the SSR bundle.
// The SPA stays for the app: dist/app.html is the shell every app route is rewritten to.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { loadEnv } from 'vite'
import { PAGES, SITE_NAME } from '../src/site/seo.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(root, 'dist')
const ssr = join(root, '.ssr')
const env = { ...loadEnv('production', root, 'VITE_'), ...process.env }
const SITE = (env.VITE_SITE_URL || 'https://invoiceiq.example.com').replace(/\/+$/, '')
if (!env.VITE_SITE_URL) console.warn(`VITE_SITE_URL is not set: using the placeholder ${SITE} for canonical, Open Graph and sitemap URLs.`)

// The app touches matchMedia while rendering the theme provider.
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
const { render } = await import(pathToFileURL(join(ssr, readdirSync(ssr).find((f) => f.startsWith('ssr') && f.endsWith('.js')))).href)

const template = readFileSync(join(dist, 'index.html'), 'utf8')
const manifest = JSON.parse(readFileSync(join(dist, '.vite', 'manifest.json'), 'utf8'))
const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

// Start fetching a page's chunks (and what they share) in parallel with the tiny entry script.
const assets = readdirSync(join(dist, 'assets'))
const chunksFor = (...entries) => {
  const seen = new Set()
  const walk = (key) => {
    const c = manifest[key]
    if (!c || seen.has(c.file)) return
    seen.add(c.file)
    c.imports?.forEach(walk)
  }
  entries.forEach((e) => walk(Object.keys(manifest).find((k) => k.endsWith(e))))
  return [...seen].filter((f) => !template.includes(f))
}
const modulePreloads = (files) => files.map((f) => `<link rel="modulepreload" crossorigin href="/${f}">`)
const fonts = assets.filter((f) => /^(fraunces|inter)-.*\.woff2$/.test(f))
const fontPreloads = fonts.map((f) => `<link rel="preload" href="/assets/${f}" as="font" type="font/woff2" crossorigin>`)
const preloads = [...fontPreloads, ...modulePreloads(chunksFor('src/site/boot.tsx'))].join('\n    ')

const jsonLd = (p) => ({
  '@context': 'https://schema.org',
  '@type': 'SoftwareApplication',
  name: SITE_NAME,
  url: `${SITE}${p.path}`,
  applicationCategory: 'BusinessApplication',
  operatingSystem: 'Web',
  description: p.description,
  image: `${SITE}/og.png`,
  offers: { '@type': 'Offer', price: '0', priceCurrency: 'INR' },
})

function head(p) {
  const url = `${SITE}${p.path === '/' ? '/' : p.path}`
  return [
    `<link rel="canonical" href="${url}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="${SITE_NAME}">`,
    `<meta property="og:title" content="${esc(p.title)}">`,
    `<meta property="og:description" content="${esc(p.description)}">`,
    `<meta property="og:url" content="${url}">`,
    `<meta property="og:image" content="${SITE}/og.png">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    `<meta property="og:image:alt" content="InvoiceIQ: invoices read, GST-checked and approved, then straight into Tally.">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${esc(p.title)}">`,
    `<meta name="twitter:description" content="${esc(p.description)}">`,
    `<meta name="twitter:image" content="${SITE}/og.png">`,
    p.path === '/' ? `<script type="application/ld+json">${JSON.stringify(jsonLd(p))}</script>` : '',
    preloads,
  ]
    .filter(Boolean)
    .join('\n    ')
}

const fill = (p, html) =>
  template
    .replace(/<title>.*?<\/title>/, `<title>${esc(p.title)}</title>`)
    .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${esc(p.description)}">`)
    .replace('</head>', `    ${head(p)}\n  </head>`)
    .replace('<div id="root"></div>', `<div id="root">${html}</div>`)

// App shell: never indexed, no landing markup to flash before the app mounts.
const shell = (extra = []) => template.replace('</head>', `    <meta name="robots" content="noindex">\n    ${[...fontPreloads, ...extra].join('\n    ')}\n  </head>`)
writeFileSync(join(dist, 'app.html'), shell(modulePreloads(chunksFor('src/app/boot.tsx'))))
// Sign-in and sign-up are the first thing many visitors open: preload the page chunk (and its form libraries) too.
for (const [path, page] of [['/login', 'pages/auth/Login.tsx'], ['/register', 'pages/auth/Register.tsx']]) {
  mkdirSync(join(dist, path), { recursive: true })
  writeFileSync(join(dist, path, 'index.html'), shell(modulePreloads(chunksFor('src/app/boot.tsx', `src/${page}`))))
}

for (const p of PAGES) {
  const html = await render(p.path)
  const out = p.path === '/' ? join(dist, 'index.html') : join(dist, p.path, 'index.html')
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, fill(p, html))
  console.log(`prerendered ${p.path} (${(html.length / 1024).toFixed(1)} KB)`)
}

writeFileSync(
  join(dist, 'sitemap.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${PAGES.map(
    (p) => `  <url><loc>${SITE}${p.path}</loc><changefreq>${p.changefreq}</changefreq><priority>${p.priority}</priority></url>`,
  ).join('\n')}\n</urlset>\n`,
)
writeFileSync(
  join(dist, 'robots.txt'),
  `User-agent: *\nAllow: /\nDisallow: /login\nDisallow: /register\nDisallow: /accept-invite\nDisallow: /dashboard\nDisallow: /invoices\nDisallow: /team\nDisallow: /approvals\nDisallow: /vendors\nDisallow: /notifications\nDisallow: /settings\nDisallow: /reports\nDisallow: /audit\nDisallow: /api/\n\nSitemap: ${SITE}/sitemap.xml\n`,
)
rmSync(ssr, { recursive: true, force: true })
if (!existsSync(join(dist, 'og.png'))) console.warn('dist/og.png is missing: run `npm run brand` and commit the result.')
