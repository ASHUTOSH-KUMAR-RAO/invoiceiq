export function LogoMark({ className = 'size-8' }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <rect width="32" height="32" rx="7" className="fill-primary" />
      <path d="M9 8.5h14M9 13.5h14M9 18.5h7" className="stroke-primary-foreground" strokeWidth="2" strokeLinecap="round" />
      <path d="M18.5 24l2.6 2.6L26 21.4" className="stroke-primary-foreground" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </svg>
  )
}

/** Landing-page logo. Plain link (no router) so the public bundle stays small; the app uses AppLogo. */
export function Logo() {
  return (
    <a href="/" className="flex items-center gap-2.5" aria-label="InvoiceIQ home">
      <LogoMark />
      <span className="font-display text-xl font-semibold tracking-tight">InvoiceIQ</span>
    </a>
  )
}
