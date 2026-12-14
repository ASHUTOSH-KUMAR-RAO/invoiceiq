// Generates the favicon set and the social image into public/ (run `npm run brand`, commit the output).
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pub = join(root, 'public')
const font = (n) => `data:font/woff2;base64,${readFileSync(join(root, 'src/fonts', n)).toString('base64')}`
const logo = readFileSync(join(pub, 'favicon.svg'), 'utf8')
const browser = await chromium.launch()
const shot = async (html, w, h, file, transparent = false) => {
  const page = await browser.newPage({ viewport: { width: w, height: h } })
  await page.setContent(html)
  await page.evaluate(() => document.fonts.ready)
  writeFileSync(join(pub, file), await page.screenshot({ omitBackground: transparent }))
  await page.close()
}
const svgAt = (size, pad = 0) => `<body style="margin:0;background:#047857;display:grid;place-items:center;width:${size}px;height:${size}px"><div style="width:${size - pad * 2}px;height:${size - pad * 2}px">${logo.replace('<svg ', '<svg width="100%" height="100%" ')}</div></body>`
const plain = (size) => `<body style="margin:0;width:${size}px;height:${size}px">${logo.replace('<svg ', '<svg width="100%" height="100%" ')}</body>`

await shot(plain(32), 32, 32, 'favicon-32.png', true)
await shot(plain(180), 180, 180, 'apple-touch-icon.png')
await shot(plain(192), 192, 192, 'icon-192.png', true)
await shot(plain(512), 512, 512, 'icon-512.png', true)
await shot(svgAt(512, 90), 512, 512, 'icon-maskable-512.png') // safe zone for maskable icons

// favicon.ico: a PNG inside an ICO container (supported everywhere that still asks for .ico)
const png = readFileSync(join(pub, 'favicon-32.png'))
const ico = Buffer.alloc(22)
ico.writeUInt16LE(1, 2); ico.writeUInt16LE(1, 4)
ico[6] = 32; ico[7] = 32; ico.writeUInt16LE(1, 10); ico.writeUInt16LE(32, 12)
ico.writeUInt32LE(png.length, 14); ico.writeUInt32LE(22, 18)
writeFileSync(join(pub, 'favicon.ico'), Buffer.concat([ico, png]))

// Social card, 1200x630: the ruled sheet, the headline, and a small ledger of the checks.
const og = `<style>
@font-face{font-family:F;src:url(${font('fraunces.woff2')});font-weight:400 700}
@font-face{font-family:M;src:url(${font('jetbrains-mono.woff2')});font-weight:400 700}
*{box-sizing:border-box}body{margin:0;width:1200px;height:630px;background:#f6f0e0;color:#1c1a16;font-family:F;position:relative;overflow:hidden;
background-image:linear-gradient(90deg,transparent 71px,rgba(194,69,58,.3) 71px,rgba(194,69,58,.3) 72px,transparent 72px,transparent 78px,rgba(194,69,58,.3) 78px,rgba(194,69,58,.3) 79px,transparent 79px),repeating-linear-gradient(to bottom,transparent 0,transparent 31px,rgba(52,86,120,.12) 31px,rgba(52,86,120,.12) 32px)}
.brand{position:absolute;left:120px;top:64px;display:flex;align-items:center;gap:16px;font-size:34px;font-weight:600}
.brand svg{width:48px;height:48px}
h1{position:absolute;left:120px;top:160px;width:640px;margin:0;font-size:68px;line-height:1.06;font-weight:600;letter-spacing:-.015em}
.card{position:absolute;right:64px;top:112px;width:330px;background:#fbf7ec;border:1px solid #d6cbb0;border-radius:10px;box-shadow:0 2px 8px rgba(60,45,15,.15);padding:24px;font-family:M;font-size:16px}
.card b{display:block;font-family:F;font-size:24px;margin-bottom:14px}
.row{display:flex;justify-content:space-between;padding:9px 0;border-top:1px solid #d6cbb0}
.ok{margin-top:14px;color:#065f46;font-size:15px;line-height:1.9}
.bar{position:absolute;left:0;right:0;bottom:0;height:10px;background:#047857}
</style><body>
<div class="brand">${logo.replace('<svg ', '<svg ')}InvoiceIQ</div>
<h1>Invoices read, GST-checked and approved, then straight into Tally.</h1>
<div class="card"><b>Sharma Office Supplies</b>
<div class="row"><span>Subtotal</span><span>17,300.00</span></div><div class="row"><span>CGST 9%</span><span>1,557.00</span></div><div class="row"><span>SGST 9%</span><span>1,557.00</span></div><div class="row"><span><strong>Total</strong></span><span><strong>20,414.00</strong></span></div>
<div class="ok">GSTIN check digit valid<br>CGST + SGST apply<br>Totals add up</div></div>
<div class="bar"></div></body>`
await shot(og, 1200, 630, 'og.png')
await browser.close()
console.log('brand assets written to public/')
