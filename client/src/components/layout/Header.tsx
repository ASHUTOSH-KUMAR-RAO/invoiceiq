import { BarChart3, Bell, Building2, ClipboardCheck, FileText, LayoutDashboard, LogOut, Menu, ScrollText, Settings, Users } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Avatar } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { RoleBadge } from '@/components/ui/role-badge'
import { Skeleton } from '@/components/ui/skeleton'
import { useAuth } from '@/providers/auth'
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { cn } from '@/lib/utils'
import { AppLogo } from './AppLogo'
import { NotificationBell } from './NotificationBell'
import { ThemeToggle } from './ThemeToggle'
import { UserMenu, useSignOut } from './UserMenu'

export function Header() {
  const [scrolled, setScrolled] = useState(false)
  const [open, setOpen] = useState(false)
  const { status, me, role } = useAuth()
  const signOut = useSignOut()
  const signedIn = status === 'authenticated' && me && role

  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8)
    on()
    window.addEventListener('scroll', on, { passive: true })
    return () => window.removeEventListener('scroll', on)
  }, [])

  return (
    <header
      className={cn(
        'sticky top-0 z-40 border-b transition-[background-color,border-color,backdrop-filter] duration-200',
        scrolled ? 'border-border bg-background/85 backdrop-blur-md' : 'border-transparent bg-transparent',
      )}
    >
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-5 md:px-8">
        <AppLogo to={signedIn ? '/dashboard' : '/login'} />
        <div className="hidden items-center gap-1 md:flex">
          {signedIn && (
            <>
              <Button variant="ghost" asChild>
                <Link to="/invoices"><FileText /> Invoices</Link>
              </Button>
              {(role === 'ADMIN' || role === 'APPROVER') && (
                <Button variant="ghost" asChild>
                  <Link to="/approvals"><ClipboardCheck /> Approvals</Link>
                </Button>
              )}
              <Button variant="ghost" asChild>
                <Link to="/vendors"><Building2 /> Vendors</Link>
              </Button>
              <NotificationBell />
            </>
          )}
          <ThemeToggle />
          {signedIn ? (
            <UserMenu />
          ) : status === 'loading' ? (
            <Skeleton className="size-11 rounded-full" />
          ) : (
            <>
              <Button variant="ghost" asChild>
                <Link to="/login">Sign in</Link>
              </Button>
              <Button asChild>
                <Link to="/register">Create account</Link>
              </Button>
            </>
          )}
        </div>

        <div className="flex items-center gap-1 md:hidden">
        {signedIn && <NotificationBell />}
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetTrigger asChild>
            <Button variant="ghost" size="icon" className="md:hidden" aria-label="Open menu">
              <Menu className="size-5" />
            </Button>
          </SheetTrigger>
          <SheetContent>
            <div className="border-b px-5 py-4">
              <SheetTitle>Menu</SheetTitle>
              <SheetDescription className="sr-only">Account links and theme</SheetDescription>
            </div>
            <nav className="flex flex-1 flex-col gap-3 p-5">
              {signedIn ? (
                <>
                  <div className="mb-2 flex items-center gap-3">
                    <Avatar name={me.user.name} className="size-11" />
                    <div className="min-w-0">
                      <p className="truncate font-medium">{me.user.name}</p>
                      <p className="flex items-center gap-2 text-sm text-muted-foreground">
                        <span className="truncate">{me.active_organization.name}</span> <RoleBadge role={role} />
                      </p>
                    </div>
                  </div>
                  <SheetClose asChild>
                    <Button asChild size="lg" variant="outline" className="justify-start">
                      <Link to="/dashboard"><LayoutDashboard /> Dashboard</Link>
                    </Button>
                  </SheetClose>
                  <SheetClose asChild>
                    <Button asChild size="lg" variant="outline" className="justify-start">
                      <Link to="/invoices"><FileText /> Invoices</Link>
                    </Button>
                  </SheetClose>
                  {([
                    ['/approvals', ClipboardCheck, 'Approvals', role === 'ADMIN' || role === 'APPROVER'],
                    ['/vendors', Building2, 'Vendors', true],
                    ['/reports', BarChart3, 'GST report', role === 'ADMIN' || role === 'APPROVER'],
                    ['/notifications', Bell, 'Notifications', true],
                    ['/settings', Settings, 'Settings', true],
                    ['/audit', ScrollText, 'Audit log', role === 'ADMIN'],
                  ] as const).filter((x) => x[3]).map(([to, Icon, label]) => (
                    <SheetClose asChild key={to}>
                      <Button asChild size="lg" variant="outline" className="justify-start">
                        <Link to={to}><Icon /> {label}</Link>
                      </Button>
                    </SheetClose>
                  ))}
                  <SheetClose asChild>
                    <Button asChild size="lg" variant="outline" className="justify-start">
                      <Link to="/team"><Users /> Team</Link>
                    </Button>
                  </SheetClose>
                  <Button size="lg" variant="ghost" className="justify-start" onClick={() => void signOut()}>
                    <LogOut /> Log out
                  </Button>
                </>
              ) : (
                <>
                  <SheetClose asChild>
                    <Button asChild size="lg">
                      <Link to="/register">Create account</Link>
                    </Button>
                  </SheetClose>
                  <SheetClose asChild>
                    <Button asChild size="lg" variant="outline">
                      <Link to="/login">Sign in</Link>
                    </Button>
                  </SheetClose>
                </>
              )}
            </nav>
            <div className="flex items-center justify-between border-t px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
              <span className="text-sm text-muted-foreground">Theme</span>
              <ThemeToggle align="end" />
            </div>
          </SheetContent>
        </Sheet>
        </div>
      </div>
    </header>
  )
}
