import { prerender } from 'react-dom/static'
import { SiteApp } from './SiteApp'

/** Build-time only (see scripts/prerender.mjs): the page's HTML, ready to hydrate. */
export async function render(path: string): Promise<string> {
  const { prelude } = await prerender(<SiteApp at={path} />)
  return new Response(prelude).text()
}
