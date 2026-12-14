import { createRoot } from 'react-dom/client'
import { StrictMode } from 'react'
import App from './App'

export function boot(el: HTMLElement) {
  createRoot(el).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}
