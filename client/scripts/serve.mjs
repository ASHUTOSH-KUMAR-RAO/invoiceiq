// Serves dist/ the way Vercel will: real files first, then folder indexes, then app.html for app routes.
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { createBrotliCompress, createGzip } from 'node:zlib'
import { dirname, extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist')
const port = Number(process.argv[2] ?? 4173)
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.xml': 'application/xml', '.txt': 'text/plain', '.ico': 'image/x-icon' }
const API = process.env.API_TARGET ?? 'http://localhost:8000'

createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  if (path.startsWith('/api/')) {
    const body = ['GET', 'HEAD'].includes(req.method) ? undefined : await new Promise((r) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => r(Buffer.concat(c))) })
    const up = await fetch(API + path + (new URL(req.url, 'http://x').search), { method: req.method, headers: { ...req.headers, host: new URL(API).host }, body })
    res.writeHead(up.status, Object.fromEntries(up.headers))
    return res.end(Buffer.from(await up.arrayBuffer()))
  }
  let file = normalize(join(dist, path))
  if (!file.startsWith(dist)) { res.writeHead(403); return res.end() }
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
  if (!existsSync(file) || !statSync(file).isFile()) file = path.includes('.') && !path.endsWith('.html') ? '' : join(dist, 'app.html')
  if (!file) { res.writeHead(404); return res.end('Not found') }
  const immutable = file.includes(`${join(dist, 'assets')}`)
  const type = TYPES[extname(file)] ?? 'application/octet-stream'
  const accept = String(req.headers['accept-encoding'] ?? '')
  const text = /html|javascript|css|svg|json|xml|text/.test(type)
  const enc = !text ? '' : accept.includes('br') ? 'br' : accept.includes('gzip') ? 'gzip' : ''
  res.writeHead(200, { 'content-type': type, 'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache', vary: 'accept-encoding', ...(enc && { 'content-encoding': enc }) })
  const src = createReadStream(file)
  if (enc === 'br') src.pipe(createBrotliCompress()).pipe(res)
  else if (enc === 'gzip') src.pipe(createGzip()).pipe(res)
  else src.pipe(res)
}).listen(port, () => console.log(`http://localhost:${port}`))
