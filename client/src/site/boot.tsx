import { StrictMode } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { SiteApp } from './SiteApp'

export function boot(el: HTMLElement) {
  const app = (
    <StrictMode>
      <SiteApp />
    </StrictMode>
  )
  // Prerendered pages already contain the markup: attach to it instead of repainting.
  if (el.hasChildNodes()) hydrateRoot(el, app)
  else createRoot(el).render(app)
}
