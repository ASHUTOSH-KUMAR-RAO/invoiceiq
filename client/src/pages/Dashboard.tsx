import { ArrowRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { RoleBadge } from '@/components/ui/role-badge'
import { ROLE_INFO } from '@/lib/types'
import { useAuth } from '@/providers/auth'

const greeting = () => {
  const h = new Date().getHours()
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

export default function Dashboard() {
  const { me, role } = useAuth()
  if (!me || !role) return null
  const org = me.active_organization
  return (
    <section className="mx-auto max-w-6xl px-5 pt-12 md:px-8 md:pt-16">
      <h1 className="text-4xl font-semibold md:text-5xl">
        {greeting()}, {me.user.name.split(' ')[0]}
      </h1>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <p className="text-lg text-muted-foreground">{org.name}</p>
        <RoleBadge role={role} />
      </div>

      <div className="sheet mt-10 max-w-2xl p-6 md:p-8">
        <h2 className="text-2xl font-semibold">Your role here</h2>
        <p className="mt-2 text-muted-foreground">{ROLE_INFO[role].blurb}</p>
        <p className="mt-4 text-sm text-muted-foreground">
          Invoice upload, review and approval will appear on this page as they are added to your workspace.
        </p>
        <Button asChild variant="outline" className="mt-6">
          <Link to="/team">
            See your team <ArrowRight />
          </Link>
        </Button>
      </div>
    </section>
  )
}
