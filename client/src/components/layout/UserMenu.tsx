import { Bell, Building2, ClipboardCheck, FileText, LayoutDashboard, LogOut, ScrollText, Settings, Users, BarChart3 } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { Avatar } from '@/components/ui/avatar'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { RoleBadge } from '@/components/ui/role-badge'
import { useAuth } from '@/providers/auth'

export function useSignOut() {
  const { logout } = useAuth()
  const navigate = useNavigate()
  return async () => {
    await logout()
    navigate('/login', { replace: true })
    toast.success('Signed out')
  }
}

export function UserMenu() {
  const { me, role } = useAuth()
  const signOut = useSignOut()
  if (!me || !role) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="rounded-full" aria-label={`Account menu for ${me.user.name}`}>
        <Avatar name={me.user.name} className="size-11" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel>
          <p className="truncate font-medium">{me.user.name}</p>
          <p className="num truncate text-xs text-muted-foreground">{me.user.email}</p>
          <p className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
            <span className="truncate">{me.active_organization.name}</span> <RoleBadge role={role} />
          </p>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/dashboard"><LayoutDashboard /> Dashboard</Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to="/invoices"><FileText /> Invoices</Link>
        </DropdownMenuItem>
        {(role === 'ADMIN' || role === 'APPROVER') && (
          <DropdownMenuItem asChild>
            <Link to="/approvals"><ClipboardCheck /> Approvals</Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem asChild>
          <Link to="/vendors"><Building2 /> Vendors</Link>
        </DropdownMenuItem>
        {(role === 'ADMIN' || role === 'APPROVER') && (
          <DropdownMenuItem asChild>
            <Link to="/reports"><BarChart3 /> GST report</Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem asChild>
          <Link to="/notifications"><Bell /> Notifications</Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to="/team"><Users /> Team</Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to="/settings"><Settings /> Settings</Link>
        </DropdownMenuItem>
        {role === 'ADMIN' && (
          <DropdownMenuItem asChild>
            <Link to="/audit"><ScrollText /> Audit log</Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void signOut()}>
          <LogOut /> Log out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
