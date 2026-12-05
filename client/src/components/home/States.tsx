import { Badge, STATUSES, StatusBadge, type InvoiceStatus } from '@/components/ui/badge'
import { formatINR } from '@/lib/format'

const MEANING: Record<InvoiceStatus, string> = {
  pending: 'Read and valid, waiting for an approver.',
  review: 'A field failed a check and needs a human.',
  approved: 'Signed off and ready to pay.',
  rejected: 'Sent back with a reason.',
  paid: 'Payment recorded against the invoice.',
  duplicate: 'Matches an invoice already in the books.',
}
const SCALE = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const

export function States() {
  return (
    <section id="states" className="mx-auto max-w-6xl px-5 pt-24 md:px-8">
      <div className="sheet p-6 md:p-10">
        <div className="max-w-xl">
          <h2 className="text-3xl font-semibold md:text-4xl">Every state has its own mark</h2>
          <p className="mt-3 text-muted-foreground">
            Colour helps, but the icon and the word carry the meaning, so nothing depends on telling green from red.
          </p>
        </div>

        <ul className="mt-8 grid gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
          {(Object.keys(STATUSES) as InvoiceStatus[]).map((s) => (
            <li key={s} className="flex flex-col items-start gap-2">
              <StatusBadge status={s} />
              <span className="text-sm text-muted-foreground">{MEANING[s]}</span>
            </li>
          ))}
        </ul>

        <div className="mt-10 grid gap-8 border-t pt-8 md:grid-cols-2">
          <div>
            <h3 className="text-lg font-semibold">Emerald, used sparingly</h3>
            <div className="mt-3 flex overflow-hidden rounded-md border" role="img" aria-label="Emerald scale from 50 to 950">
              {SCALE.map((n) => (
                <div key={n} className="h-12 flex-1" style={{ background: `var(--color-emerald-${n})` }} />
              ))}
            </div>
            <p className="num mt-2 flex justify-between text-xs text-muted-foreground">
              <span>50</span>
              <span>500</span>
              <span>950</span>
            </p>
          </div>
          <div>
            <h3 className="text-lg font-semibold">Figures in a ledger face</h3>
            <p className="num mt-3 text-2xl">{formatINR(123456)}</p>
            <p className="num text-sm text-muted-foreground">INV-2026-0418 · 12 Nov 2026</p>
            <Badge className="mt-3" variant="outline">Fraunces, Inter, JetBrains Mono</Badge>
          </div>
        </div>
      </div>
    </section>
  )
}
