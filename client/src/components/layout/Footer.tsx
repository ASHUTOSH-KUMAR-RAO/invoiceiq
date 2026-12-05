import { Link } from 'react-router-dom'
import { Logo } from './Logo'
import { ThemeToggle } from './ThemeToggle'

const product = [
  { to: '/#upload', label: 'Upload' },
  { to: '/#reading', label: 'Extraction' },
  { to: '/#states', label: 'Approval states' },
]
const legal = [
  { to: '/privacy', label: 'Privacy' },
  { to: '/terms', label: 'Terms' },
]

function Column({ title, links }: { title: string; links: { to: string; label: string }[] }) {
  return (
    <nav aria-label={title}>
      <h2 className="font-sans text-sm font-semibold tracking-normal">{title}</h2>
      <ul className="mt-3 space-y-1">
        {links.map((l) => (
          <li key={l.to}>
            <Link to={l.to} className="inline-block py-1.5 text-sm text-muted-foreground hover:text-foreground hover:underline underline-offset-4">
              {l.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}

export function Footer() {
  return (
    <footer className="mt-24 border-t bg-background/60 backdrop-blur-sm">
      <div className="mx-auto max-w-6xl px-5 md:px-8">
        <div className="grid grid-cols-2 gap-x-6 gap-y-10 py-12 md:grid-cols-[1.6fr_1fr_1fr]">
          <div className="col-span-2 md:col-span-1">
            <Logo />
            <p className="mt-4 max-w-xs text-sm text-muted-foreground">
              Accounts payable that reads every invoice, checks the maths, and keeps the approval trail.
            </p>
          </div>
          <Column title="Product" links={product} />
          <Column title="Legal" links={legal} />
        </div>
        <div className="flex items-center justify-between border-t py-3">
          <p className="text-sm text-muted-foreground">Made by Avishka</p>
          <ThemeToggle />
        </div>
      </div>
    </footer>
  )
}
