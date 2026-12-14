import { lazy, Suspense } from 'react'
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router-dom'
import { AuthLayout } from '@/components/auth/AuthLayout'
import { PageSkeleton, ProtectedRoute, PublicRoute } from '@/components/auth/guards'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { Layout } from '@/components/layout/Layout'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AuthProvider } from '@/providers/auth'
import { LiveProvider } from '@/providers/live'
import { QueryProvider } from '@/providers/query'
import { ThemeProvider } from '@/providers/theme'

const NotFound = lazy(() => import('@/pages/NotFound'))
const Dashboard = lazy(() => import('@/pages/Dashboard'))
const Invoices = lazy(() => import('@/pages/Invoices'))
const InvoiceDetail = lazy(() => import('@/pages/InvoiceDetail'))
const Approvals = lazy(() => import('@/pages/Approvals'))
const Vendors = lazy(() => import('@/pages/Vendors'))
const VendorDetail = lazy(() => import('@/pages/VendorDetail'))
const Notifications = lazy(() => import('@/pages/Notifications'))
const Settings = lazy(() => import('@/pages/Settings'))
const Reports = lazy(() => import('@/pages/Reports'))
const Audit = lazy(() => import('@/pages/Audit'))
const Team = lazy(() => import('@/pages/Team'))
const Login = lazy(() => import('@/pages/auth/Login'))
const Register = lazy(() => import('@/pages/auth/Register'))
const AcceptInvite = lazy(() => import('@/pages/auth/AcceptInvite'))

const router = createBrowserRouter([
  {
    element: <AuthLayout />,
    children: [
      {
        element: <PublicRoute />,
        children: [
          { path: '/login', element: <Login /> },
          { path: '/register', element: <Register /> },
        ],
      },
      { path: '/accept-invite', element: <AcceptInvite /> },
    ],
  },
  {
    element: <Layout />,
    children: [
      // The landing page is a separate bundle (src/site); this only catches in-app links to "/".
      { index: true, element: <Navigate to="/dashboard" replace /> },
      {
        element: <ProtectedRoute />,
        children: [
          { path: '/dashboard', element: <Dashboard /> },
          { path: '/invoices', element: <Invoices /> },
          { path: '/invoices/:id', element: <InvoiceDetail /> },
          { path: '/team', element: <Team /> },
          { path: '/approvals', element: <Approvals /> },
          { path: '/vendors', element: <Vendors /> },
          { path: '/vendors/:id', element: <VendorDetail /> },
          { path: '/notifications', element: <Notifications /> },
          { path: '/settings', element: <Settings /> },
          { path: '/reports', element: <Reports /> },
          { path: '/audit', element: <Audit /> },
        ],
      },
      { path: '*', element: <NotFound /> },
    ],
  },
])

// A data router (not <BrowserRouter>) so the review screen can block navigation with unsaved edits.
export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <QueryProvider>
          <AuthProvider>
            <LiveProvider>
              <TooltipProvider>
                <Suspense fallback={<PageSkeleton />}>
                  <RouterProvider router={router} />
                </Suspense>
                <Toaster />
              </TooltipProvider>
            </LiveProvider>
          </AuthProvider>
        </QueryProvider>
      </ThemeProvider>
    </ErrorBoundary>
  )
}
