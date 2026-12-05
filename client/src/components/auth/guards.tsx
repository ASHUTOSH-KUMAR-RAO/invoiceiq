import type { ReactNode } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { Skeleton } from '@/components/ui/skeleton'
import type { Role } from '@/lib/types'
import { useAuth } from '@/providers/auth'
import { NetworkFallback } from './NetworkFallback'

export function PageSkeleton() {
  return (
    <div className="mx-auto max-w-6xl space-y-4 px-5 py-16 md:px-8" role="status" aria-label="Loading">
      <Skeleton className="h-10 w-2/3 max-w-md" />
      <Skeleton className="h-5 w-1/2 max-w-sm" />
      <Skeleton className="h-48 w-full" />
    </div>
  )
}

export function ProtectedRoute() {
  const { status } = useAuth()
  const location = useLocation()
  if (status === 'loading') return <PageSkeleton />
  if (status === 'error') return <NetworkFallback />
  if (status === 'anonymous') return <Navigate to="/login" replace state={{ from: location }} />
  return <Outlet />
}

export function PublicRoute() {
  const { status } = useAuth()
  const location = useLocation()
  if (status === 'loading') return <PageSkeleton />
  if (status === 'error') return <NetworkFallback />
  if (status === 'authenticated') {
    const from = (location.state as { from?: { pathname: string; search: string } } | null)?.from
    return <Navigate to={from ? from.pathname + from.search : '/dashboard'} replace />
  }
  return <Outlet />
}

/** Renders children only for the listed roles. The server enforces the same rules. */
export function RoleGate({ roles, children, fallback = null }: { roles: Role[]; children: ReactNode; fallback?: ReactNode }) {
  const { role } = useAuth()
  return role && roles.includes(role) ? <>{children}</> : <>{fallback}</>
}
