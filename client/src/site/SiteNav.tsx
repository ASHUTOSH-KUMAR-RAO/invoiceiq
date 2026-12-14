import { Menu, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Logo } from '@/components/layout/Logo'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { DemoButton, SignInButton } from './Cta'

const LINKS = [
  { href: '/#how', label: 'How it works' },
  { href: '/#features', label: 'Features' },
  { href: '/#gst', label: 'Indian GST' },
  { href: '/#faq', label: 'FAQ' },
]

/** Parts of the page that must not be reachable while the full-screen menu covers them. */
const BEHIND = ['#main', 'footer']

export function SiteNav() {
  const [scrolled, setScrolled] = useState(false)
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const on = () => setScrolled(scrollY > 8)
    on()
    addEventListener('scroll', on, { passive: true })
    return () => removeEventListener('scroll', on)
  }, [])

  useEffect(() => {
    if (!open) return
    const close = (refocus = false) => {
      setOpen(false)
      if (refocus) button.current?.focus()
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close(true)
    const onHash = () => close()
    const wide = matchMedia('(min-width: 1024px)')
    const onWide = () => wide.matches && close()
    addEventListener('keydown', onKey)
    addEventListener('hashchange', onHash)
    addEventListener('popstate', onHash)
    wide.addEventListener('change', onWide)
    document.documentElement.style.overflow = 'hidden'
    const behind = BEHIND.flatMap((s) => [...document.querySelectorAll<HTMLElement>(s)])
    behind.forEach((el) => el.setAttribute('inert', ''))
    panel.current?.querySelector<HTMLElement>('a,button')?.focus()
    return () => {
      removeEventListener('keydown', onKey)
      removeEventListener('hashchange', onHash)
      removeEventListener('popstate', onHash)
      wide.removeEventListener('change', onWide)
      document.documentElement.style.overflow = ''
      behind.forEach((el) => el.removeAttribute('inert'))
    }
  }, [open])

  return (
    <>
    <header className={cn('sticky top-0 z-50 border-b transition-colors duration-200', scrolled || open ? 'border-border bg-background/90 backdrop-blur-md' : 'border-transparent', open && 'bg-background')}>
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-5 md:px-8">
        <Logo />
        <nav aria-label="Main" className="hidden items-center gap-1 lg:flex">
          {LINKS.map((l) => (
            <Button key={l.href} variant="ghost" asChild>
              <a href={l.href}>{l.label}</a>
            </Button>
          ))}
        </nav>
        <div className="hidden items-center gap-2 lg:flex">
          <SignInButton size="default" />
          <DemoButton size="default" />
        </div>
        <Button
          ref={button}
          variant="ghost"
          size="icon"
          className="lg:hidden"
          aria-label={open ? 'Close menu' : 'Open menu'}
          aria-expanded={open}
          aria-controls="site-menu"
          onClick={() => setOpen((o) => !o)}
        >
          {open ? <X className="size-5" /> : <Menu className="size-5" />}
        </Button>
      </div>
    </header>

      {/* Opaque, full-height panel under the bar. A sibling of the header, not a child: the header's
          backdrop-filter would otherwise become the containing block of this fixed panel and squash it. */}
      <div
        id="site-menu"
        ref={panel}
        hidden={!open}
        className="fixed inset-x-0 bottom-0 top-16 z-40 overflow-y-auto border-t bg-background px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-4 lg:hidden"
      >
        <nav aria-label="Main" className="flex flex-col">
          {LINKS.map((l) => (
            <a key={l.href} href={l.href} onClick={() => setOpen(false)} className="border-b py-4 font-display text-2xl font-semibold">
              {l.label}
            </a>
          ))}
        </nav>
        <div className="mt-6 grid gap-3">
          <DemoButton className="w-full" />
          <SignInButton className="w-full" />
        </div>
      </div>
    </>
  )
}
