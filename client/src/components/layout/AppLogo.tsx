import { Link } from 'react-router-dom'
import { LogoMark } from './Logo'

/** In-app logo: client-side navigation to `to`. */
export function AppLogo({ to }: { to: string }) {
  return (
    <Link to={to} className="flex items-center gap-2.5" aria-label="InvoiceIQ dashboard">
      <LogoMark />
      <span className="font-display text-xl font-semibold tracking-tight">InvoiceIQ</span>
    </Link>
  )
}
