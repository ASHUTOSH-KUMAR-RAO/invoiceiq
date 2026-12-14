import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import type { Role } from '@/lib/types'

/** Shown on the dashboard until the organisation has uploaded its first document. */
export function Onboarding({ role }: { role: Role }) {
  const admin = role === 'ADMIN'
  const steps = [
    { title: 'Upload an invoice', text: 'A PDF or a phone photo, up to 10 MB. Reading starts as soon as it lands.' },
    { title: 'Check what was read', text: 'Fields the reader is unsure about are flagged. Correct them, then submit for approval.' },
    {
      title: 'Ask a second person to approve',
      text: admin
        ? 'Whoever uploaded or reviewed an invoice cannot approve it. Invite a teammate from Team.'
        : 'Whoever uploaded or reviewed an invoice cannot approve it, so an approver or admin signs off.',
    },
    {
      title: 'Export to Tally or Excel',
      text: admin ? 'Set your ledger names under Settings, then export approved invoices from the invoice list.' : 'Approved invoices can be exported by an approver or admin.',
    },
  ]
  return (
    <section aria-labelledby="start-h" className="sheet mt-8 px-6 py-8 md:px-8">
      <h2 id="start-h" className="text-2xl font-semibold">Start with one invoice</h2>
      <p className="mt-1 max-w-xl text-muted-foreground">Four steps take an invoice from upload to the books. This panel disappears once you have uploaded your first one.</p>
      <ol className="mt-6 grid gap-x-8 gap-y-5 md:grid-cols-2">
        {steps.map((s, i) => (
          <li key={s.title} className="flex gap-3">
            <span className="num mt-0.5 grid size-7 shrink-0 place-items-center rounded-full border border-input text-sm" aria-hidden="true">{i + 1}</span>
            <div>
              <h3 className="text-base font-semibold">{s.title}</h3>
              <p className="text-sm text-muted-foreground">{s.text}</p>
            </div>
          </li>
        ))}
      </ol>
      <div className="mt-6 flex flex-wrap gap-3">
        <Button asChild size="lg"><Link to="/invoices">Upload your first invoice</Link></Button>
        {admin && <Button asChild size="lg" variant="outline"><Link to="/team">Invite a teammate</Link></Button>}
      </div>
    </section>
  )
}
