import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, Loader2, RotateCcw, Trash2, UserMinus } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { RoleGate } from '@/components/auth/guards'
import { Avatar } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { RoleBadge } from '@/components/ui/role-badge'
import { Select } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { ApiError, get, send } from '@/lib/api'
import { formatDate } from '@/lib/format'
import { ROLE_INFO, ROLES, type Invitation, type InvitationCreated, type Member, type Role } from '@/lib/types'
import { useAuth } from '@/providers/auth'

const errMessage = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Try again.')

export default function Team() {
  const { me, role, refreshMe, logout } = useAuth()
  const qc = useQueryClient()
  const orgId = me?.active_organization.id
  const isAdmin = role === 'ADMIN'
  const [removing, setRemoving] = useState<Member | null>(null)
  const [created, setCreated] = useState<InvitationCreated | null>(null)
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteRole, setInviteRole] = useState<Role>('UPLOADER')
  const [inviteError, setInviteError] = useState<string | null>(null)

  const members = useQuery({ queryKey: ['members', orgId], queryFn: () => get<Member[]>('/orgs/current/members') })
  const invites = useQuery({ queryKey: ['invitations', orgId], queryFn: () => get<Invitation[]>('/orgs/current/invitations'), enabled: isAdmin })
  const refetchAll = () => Promise.all([qc.invalidateQueries({ queryKey: ['members', orgId] }), qc.invalidateQueries({ queryKey: ['invitations', orgId] })])

  const changeRole = useMutation({
    mutationFn: ({ id, role }: { id: string; role: Role }) => send('patch', `/orgs/current/members/${id}`, { role }),
    onSuccess: async (_d, v) => {
      toast.success('Role updated')
      await refetchAll()
      if (v.id === me?.user.id) await refreshMe()
    },
    onError: (e) => toast.error(errMessage(e)),
  })
  const remove = useMutation({
    mutationFn: (m: Member) => send('delete', `/orgs/current/members/${m.user_id}`),
    onSuccess: async (_d, m) => {
      toast.success(`${m.name} was removed`)
      setRemoving(null)
      if (m.user_id === me?.user.id) await logout()
      else await refetchAll()
    },
    onError: (e) => {
      setRemoving(null)
      toast.error(errMessage(e))
    },
  })
  const invite = useMutation({
    mutationFn: () => send<InvitationCreated>('post', '/orgs/current/invitations', { email: inviteEmail.trim(), role: inviteRole }),
    onSuccess: async (data) => {
      setCreated(data)
      setInviteEmail('')
      setInviteError(null)
      await refetchAll()
    },
    onError: (e) => setInviteError(errMessage(e)),
  })
  const revoke = useMutation({
    mutationFn: (id: string) => send('delete', `/orgs/current/invitations/${id}`),
    onSuccess: async () => {
      toast.success('Invitation revoked')
      await refetchAll()
    },
    onError: (e) => toast.error(errMessage(e)),
  })

  const list = members.data ?? []
  const adminCount = list.filter((m) => m.role === 'ADMIN').length

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success('Link copied')
    } catch {
      toast.error('Could not copy. Select the link and copy it manually.')
    }
  }

  return (
    <section className="mx-auto max-w-6xl px-5 pt-12 md:px-8 md:pt-16">
      <h1 className="text-4xl font-semibold md:text-5xl">Team</h1>
      <p className="mt-2 text-muted-foreground">
        {isAdmin ? 'Invite people and choose what they can do in' : 'People who work in'} {me?.active_organization.name}.
      </p>

      <div className="mt-10 grid gap-8 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:items-start">
        <div className="sheet overflow-hidden">
          <h2 className="border-b px-5 py-4 text-xl font-semibold">Members{members.data && <span className="num ml-2 text-sm font-normal text-muted-foreground">{list.length}</span>}</h2>
          {members.isPending ? (
            <div className="space-y-3 p-5" role="status" aria-label="Loading members">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-14 w-full" />
              ))}
            </div>
          ) : members.isError ? (
            <div role="alert" className="p-6 text-center">
              <p className="font-medium">We couldn't load your team.</p>
              <p className="mt-1 text-sm text-muted-foreground">{errMessage(members.error)}</p>
              <Button className="mt-4" variant="outline" onClick={() => void members.refetch()}>
                <RotateCcw /> Try again
              </Button>
            </div>
          ) : (
            <ul className="divide-y">
              {list.map((m) => {
                const isLastAdmin = m.role === 'ADMIN' && adminCount <= 1
                return (
                  <li key={m.user_id} className="flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4">
                    <Avatar name={m.name} />
                    <div className="min-w-0 flex-1 basis-40">
                      <p className="truncate font-medium">
                        {m.name}
                        {m.user_id === me?.user.id && <span className="ml-2 text-sm font-normal text-muted-foreground">(you)</span>}
                      </p>
                      <p className="num truncate text-sm text-muted-foreground">{m.email}</p>
                    </div>
                    <RoleGate roles={['ADMIN']} fallback={<RoleBadge role={m.role} />}>
                      <div className="flex w-full items-center gap-2 sm:w-auto">
                        <label className="sr-only" htmlFor={`role-${m.user_id}`}>
                          Role for {m.name}
                        </label>
                        <Select
                          id={`role-${m.user_id}`}
                          value={m.role}
                          disabled={isLastAdmin || changeRole.isPending}
                          title={isLastAdmin ? 'Promote another admin first' : undefined}
                          onChange={(e) => changeRole.mutate({ id: m.user_id, role: e.target.value as Role })}
                          className="sm:w-36"
                        >
                          {ROLES.map((r) => (
                            <option key={r} value={r}>
                              {ROLE_INFO[r].label}
                            </option>
                          ))}
                        </Select>
                        <Button
                          variant="outline"
                          size="icon"
                          aria-label={`Remove ${m.name}`}
                          disabled={isLastAdmin}
                          title={isLastAdmin ? 'Promote another admin first' : `Remove ${m.name}`}
                          onClick={() => setRemoving(m)}
                        >
                          <UserMinus />
                        </Button>
                      </div>
                    </RoleGate>
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        <RoleGate roles={['ADMIN']}>
          <div className="space-y-8">
            <div className="sheet p-5 md:p-6">
              <h2 className="text-xl font-semibold">Invite someone</h2>
              <form
                className="mt-4 space-y-4"
                onSubmit={(e) => {
                  e.preventDefault()
                  setCreated(null)
                  invite.mutate()
                }}
              >
                <div className="space-y-2">
                  <label htmlFor="invite-email" className="block text-sm font-medium">
                    Email
                  </label>
                  <Input id="invite-email" type="email" required autoComplete="off" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} aria-invalid={!!inviteError} aria-describedby={inviteError ? 'invite-error' : undefined} />
                </div>
                <div className="space-y-2">
                  <label htmlFor="invite-role" className="block text-sm font-medium">
                    Role
                  </label>
                  <Select id="invite-role" value={inviteRole} onChange={(e) => setInviteRole(e.target.value as Role)} aria-describedby="invite-role-hint">
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_INFO[r].label}
                      </option>
                    ))}
                  </Select>
                  <p id="invite-role-hint" className="text-sm text-muted-foreground">
                    {ROLE_INFO[inviteRole].blurb}
                  </p>
                </div>
                {inviteError && (
                  <p id="invite-error" role="alert" className="text-sm font-medium text-destructive">
                    {inviteError}
                  </p>
                )}
                <Button type="submit" size="lg" className="w-full" disabled={invite.isPending} aria-busy={invite.isPending}>
                  {invite.isPending ? (
                    <>
                      <Loader2 className="animate-spin" aria-hidden="true" /> Creating link…
                    </>
                  ) : (
                    'Create invite link'
                  )}
                </Button>
              </form>

              {created && (
                <div className="mt-5 space-y-2 border-t pt-5" role="status">
                  <label htmlFor="invite-link" className="block text-sm font-medium">
                    Invite link for <span className="num">{created.invitation.email}</span>
                  </label>
                  <div className="flex gap-2">
                    <Input id="invite-link" readOnly value={created.invite_link} onFocus={(e) => e.currentTarget.select()} className="num text-xs" />
                    <Button variant="outline" size="icon" aria-label="Copy invite link" onClick={() => void copy(created.invite_link)}>
                      <Copy />
                    </Button>
                  </div>
                  <p className="text-sm text-muted-foreground">Email delivery isn't set up yet, so send this link yourself. It works once and expires on {formatDate(created.invitation.expires_at)}.</p>
                </div>
              )}
            </div>

            <div className="sheet overflow-hidden">
              <h2 className="border-b px-5 py-4 text-xl font-semibold">Pending invitations</h2>
              {invites.isError ? (
                <p role="alert" className="p-5 text-sm text-muted-foreground">
                  Couldn't load invitations.{' '}
                  <button className="font-medium text-foreground underline underline-offset-4" onClick={() => void invites.refetch()}>
                    Retry
                  </button>
                </p>
              ) : !invites.data?.length ? (
                <p className="p-5 text-sm text-muted-foreground">{invites.isPending ? 'Loading…' : 'No open invitations.'}</p>
              ) : (
                <ul className="divide-y">
                  {invites.data.map((i) => (
                    <li key={i.id} className="flex items-center gap-3 px-5 py-3.5">
                      <div className="min-w-0 flex-1">
                        <p className="num truncate text-sm">{i.email}</p>
                        <p className="text-xs text-muted-foreground">
                          {ROLE_INFO[i.role].label} · expires <span className="num">{formatDate(i.expires_at)}</span>
                        </p>
                      </div>
                      <Button variant="ghost" size="icon" aria-label={`Revoke invitation for ${i.email}`} disabled={revoke.isPending} onClick={() => revoke.mutate(i.id)}>
                        <Trash2 />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </RoleGate>
      </div>

      <Dialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)}>
        <DialogContent>
          <DialogTitle>Remove {removing?.name}?</DialogTitle>
          <DialogDescription>They lose access to {me?.active_organization.name} immediately. You can invite them again later.</DialogDescription>
          <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <DialogClose asChild>
              <Button variant="outline">Keep member</Button>
            </DialogClose>
            <Button disabled={remove.isPending} aria-busy={remove.isPending} onClick={() => removing && remove.mutate(removing)}>
              {remove.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : null} Remove member
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  )
}
