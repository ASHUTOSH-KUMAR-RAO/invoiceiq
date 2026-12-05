import { zodResolver } from '@hookform/resolvers/zod'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { FormAlert, PasswordField, SubmitButton, TextField } from '@/components/auth/forms'
import { PageSkeleton } from '@/components/auth/guards'
import { NetworkFallback } from '@/components/auth/NetworkFallback'
import { Button } from '@/components/ui/button'
import { RoleBadge } from '@/components/ui/role-badge'
import { ApiError, send } from '@/lib/api'
import { applyServerError } from '@/lib/forms'
import { joinSchema, type JoinValues } from '@/lib/schemas'
import { ROLE_INFO, type InvitationPreview, type SessionPayload } from '@/lib/types'
import { useAuth } from '@/providers/auth'

export default function AcceptInvite() {
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''
  const location = useLocation()
  const navigate = useNavigate()
  const { status, me, applySession, logout } = useAuth()
  const [formError, setFormError] = useState<string | null>(null)
  const [joining, setJoining] = useState(false)

  const preview = useQuery({
    queryKey: ['invite-preview', token],
    queryFn: () => send<InvitationPreview>('post', '/invitations/preview', { token }),
    enabled: !!token,
    retry: false,
  })
  const form = useForm<JoinValues>({ resolver: zodResolver(joinSchema) })

  if (!token || (preview.error instanceof ApiError && preview.error.code === 'invitation_invalid')) {
    return (
      <div>
        <h1 className="text-4xl font-semibold">This invitation can't be used</h1>
        <p className="mt-2 text-muted-foreground">It may have expired or already been accepted. Ask your admin to send a new link.</p>
        <Button asChild className="mt-6">
          <Link to="/login">Go to sign in</Link>
        </Button>
      </div>
    )
  }
  if (preview.error) return <NetworkFallbackInline onRetry={() => void preview.refetch()} />
  if (status === 'loading' || preview.isPending) return <PageSkeleton />
  if (status === 'error') return <NetworkFallback />
  const inv = preview.data

  const finish = async (body: Record<string, unknown>) => {
    setFormError(null)
    setJoining(true)
    try {
      const session = await send<SessionPayload>('post', '/invitations/accept', { token, ...body })
      applySession(session)
      toast.success(`You joined ${inv.organization_name}`)
      navigate('/dashboard', { replace: true })
    } catch (e) {
      setFormError(applyServerError(e, form.setError))
    } finally {
      setJoining(false)
    }
  }

  const signedInAsInvitee = status === 'authenticated' && me?.user.email === inv.email
  const returnState = { from: { pathname: location.pathname, search: location.search } }

  return (
    <div>
      <h1 className="text-4xl font-semibold">Join {inv.organization_name}</h1>
      <p className="mt-2 flex flex-wrap items-center gap-2 text-muted-foreground">
        You're invited as <RoleBadge role={inv.role} />
      </p>
      <p className="mt-1 text-sm text-muted-foreground">{ROLE_INFO[inv.role].blurb}</p>

      <div className="mt-8 space-y-5">
        <FormAlert message={formError} />
        {signedInAsInvitee ? (
          <Button size="lg" className="w-full" disabled={joining} aria-busy={joining} onClick={() => void finish({})}>
            Join {inv.organization_name}
          </Button>
        ) : status === 'authenticated' ? (
          <div className="space-y-4">
            <p role="alert" className="rounded-md border px-4 py-3 text-sm">
              This invitation is for <span className="num">{inv.email}</span>, but you're signed in as <span className="num">{me?.user.email}</span>.
            </p>
            <Button variant="outline" size="lg" className="w-full" onClick={() => void logout()}>
              Sign out and continue
            </Button>
          </div>
        ) : inv.account_exists ? (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              An account already exists for <span className="num text-foreground">{inv.email}</span>. Sign in to accept.
            </p>
            <Button asChild size="lg" className="w-full">
              <Link to="/login" state={returnState}>
                Sign in to accept
              </Link>
            </Button>
          </div>
        ) : (
          <form onSubmit={form.handleSubmit((v) => finish(v))} noValidate className="space-y-5">
            <TextField label="Email" value={inv.email} readOnly aria-readonly="true" onChange={() => {}} />
            <TextField label="Your name" autoComplete="name" error={form.formState.errors.name?.message} {...form.register('name')} />
            <PasswordField
              label="Choose a password"
              autoComplete="new-password"
              strengthOf={form.watch('password') ?? ''}
              error={form.formState.errors.password?.message}
              {...form.register('password')}
            />
            <SubmitButton loading={joining} loadingText="Joining…">
              Create account and join
            </SubmitButton>
          </form>
        )}
      </div>
    </div>
  )
}

function NetworkFallbackInline({ onRetry }: { onRetry: () => void }) {
  return (
    <div role="alert">
      <h1 className="text-3xl font-semibold">We couldn't load this invitation</h1>
      <p className="mt-2 text-muted-foreground">Check your connection and try again.</p>
      <Button className="mt-6" onClick={onRetry}>
        Try again
      </Button>
    </div>
  )
}
