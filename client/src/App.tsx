import { lazy, Suspense } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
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

const Home = lazy(() => import('@/pages/Home'))
const NotFound = lazy(() => import('@/pages/NotFound'))
const Dashboard = lazy(() => import('@/pages/Dashboard'))
const Invoices = lazy(() => import('@/pages/Invoices'))
const InvoiceDetail = lazy(() => import('@/pages/InvoiceDetail'))
const Team = lazy(() => import('@/pages/Team'))
const Login = lazy(() => import('@/pages/auth/Login'))
const Register = lazy(() => import('@/pages/auth/Register'))
const AcceptInvite = lazy(() => import('@/pages/auth/AcceptInvite'))

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <QueryProvider>
          <AuthProvider>
            <LiveProvider>
            <TooltipProvider>
              <BrowserRouter>
                <Suspense fallback={<PageSkeleton />}>
                  <Routes>
                    <Route element={<AuthLayout />}>
                      <Route element={<PublicRoute />}>
                        <Route path="/login" element={<Login />} />
                        <Route path="/register" element={<Register />} />
                      </Route>
                      <Route path="/accept-invite" element={<AcceptInvite />} />
                    </Route>
                    <Route element={<Layout />}>
                      <Route index element={<Home />} />
                      <Route element={<ProtectedRoute />}>
                        <Route path="/dashboard" element={<Dashboard />} />
                        <Route path="/invoices" element={<Invoices />} />
                        <Route path="/invoices/:id" element={<InvoiceDetail />} />
                        <Route path="/team" element={<Team />} />
                      </Route>
                      <Route path="*" element={<NotFound />} />
                    </Route>
                  </Routes>
                </Suspense>
              </BrowserRouter>
              <Toaster />
            </TooltipProvider>
            </LiveProvider>
          </AuthProvider>
        </QueryProvider>
      </ThemeProvider>
    </ErrorBoundary>
  )
}
