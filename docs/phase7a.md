# Phase 7A: landing page, SEO and performance

## What changed

- **Two bundles.** `src/main.tsx` looks at the address: app routes (`/login`, `/register`, `/dashboard`, ...) load `src/app/*`, everything else loads `src/site/*`. A visitor on the landing page never downloads the router, TanStack Query, axios or the form libraries.
- **Public site** (`src/site`): landing (`/`), `/security`, `/privacy`, `/terms` and a 404. No router: pages are plain links, anchors are native.
- **Prerendered at build.** `npm run build` also builds an SSR bundle and `scripts/prerender.mjs` writes real HTML for every public page with `react-dom/static` (no browser needed, so it runs on any CI). The client then *hydrates* it.
  - `dist/index.html` is the prerendered landing page. `dist/app.html` is the SPA shell for app routes (noindex); `vercel.json` rewrites unknown paths to it.
  - `/login` and `/register` get their own shells that preload their page chunk and form libraries.
  - Head tags (title, description, canonical, Open Graph, Twitter, JSON-LD `SoftwareApplication`) come from `src/site/seo.ts`. `sitemap.xml` and `robots.txt` are generated.
  - `VITE_SITE_URL` sets absolute URLs. Unset, it falls back to `https://invoiceiq.example.com` and warns.
- **Demo sign-in.** `POST /api/auth/demo-login` signs in as `demo-admin@invoiceiq.demo` in the seeded demo workspace only. It takes no input, is off unless `DEMO_LOGIN_ENABLED=true`, returns a friendly 404 if the workspace is missing, and is rate limited. The browser bundle contains no credentials (checked by an e2e test).
- **Fonts.** Fraunces, Inter and JetBrains Mono are self-hosted in `src/fonts`, subset to Latin plus the rupee sign, with the weight (and Fraunces optical size) axes kept. Fallback faces use size-adjust and ascent/descent overrides so the swap does not shift layout. Regenerate with `pyftsubset` (see the unicode list in git history of this doc: `U+0020-007E,U+00A0-00FF,U+2013,U+2014,U+2018,U+2019,U+201C,U+201D,U+2022,U+2026,U+20B9,U+2192,U+2212,U+2713`) from the `@fontsource-variable` files.
- **Brand assets.** `npm run brand` regenerates favicons, the touch icon, manifest icons and `og.png` (1200x630) into `public/`.
- **Grain overlay.** The paper-grain layer no longer uses `mix-blend-mode`. A full-screen blend over animated content repainted the whole screen each frame and cost 600+ ms of blocking time on desktop.
- **Dashboard.** A new organisation sees a short "Start with one invoice" panel until its first upload.
- **Footer.** Only "Made by Avishka" and the theme switch, everywhere.

## Motion and reduced motion

Framer Motion drives the hero reading, the chart bars and field reveals; the marquee is CSS. Under `prefers-reduced-motion` nothing stops: steps get shorter, the scan-line glow goes, and the marquee slows from 48 s to 140 s per loop.

## Things to know

- Hydration needs the first client render to match the HTML. Anything that depends on the browser (saved theme, signed-in hint) is applied after mount.
- The mobile menu panel is a sibling of the header, not a child: the header's `backdrop-filter` would otherwise become the containing block of the fixed panel and collapse it. An e2e test checks it is full height and opaque.
- Preview production behaviour locally: `npm run build && npm run serve` (serves `dist/` with compression and the app-shell fallback on :4173).

## Try it

```powershell
npm run db:up; npm run server:migrate; npm run seed:demo
# server/.env: DEMO_LOGIN_ENABLED=true
npm run server:dev
cd client; npm run build; npm run serve     # http://localhost:4173
npx playwright test e2e/08-phase7-public.spec.ts   # needs the API on :8000 and Vite on :5173
```
