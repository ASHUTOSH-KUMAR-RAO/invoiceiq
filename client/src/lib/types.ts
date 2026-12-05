export type Role = 'ADMIN' | 'APPROVER' | 'UPLOADER'

export type Org = { id: string; name: string; slug: string }
export type User = { id: string; name: string; email: string }
export type Me = {
  user: User
  memberships: { organization: Org; role: Role }[]
  active_organization: Org & { role: Role }
}
export type SessionPayload = { access_token: string; expires_in: number; me: Me }

export type Member = { user_id: string; name: string; email: string; role: Role; joined_at: string }
export type Invitation = { id: string; email: string; role: Role; expires_at: string; created_at: string }
export type InvitationCreated = { invitation: Invitation; invite_link: string }
export type InvitationPreview = { email: string; organization_name: string; role: Role; account_exists: boolean }

export const ROLE_INFO: Record<Role, { label: string; blurb: string }> = {
  ADMIN: { label: 'Admin', blurb: 'Manages the team and workspace settings.' },
  APPROVER: { label: 'Approver', blurb: 'Reviews and approves invoices.' },
  UPLOADER: { label: 'Uploader', blurb: 'Uploads invoices for processing.' },
}
export const ROLES = Object.keys(ROLE_INFO) as Role[]
