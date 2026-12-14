import { m } from 'framer-motion'
import { formatINR } from '@/lib/format'

// Illustrative figures, labelled as a sample on the card itself.
const BARS = [
  { month: 'Jun', value: 310000 },
  { month: 'Jul', value: 352000 },
  { month: 'Aug', value: 298000 },
  { month: 'Sep', value: 401000 },
  { month: 'Oct', value: 377000 },
  { month: 'Nov', value: 482300 },
]
const MAX = Math.max(...BARS.map((b) => b.value))

export function DashboardPeek() {
  return (
    <section aria-label="Example of the analytics dashboard" className="sheet p-5">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="font-display text-lg font-semibold">Spend, last 6 months</h3>
        <span className="text-xs text-muted-foreground">Sample data</span>
      </div>
      <dl className="mt-3 grid grid-cols-3 gap-3">
        {[
          ['Awaiting approval', '7'],
          ['Overdue', '2'],
          ['Approved this month', formatINR(482300).replace('.00', '')],
        ].map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{k}</dt>
            <dd className="num text-base font-semibold">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-4 flex h-24 items-end gap-2 border-b" role="img" aria-label={`Monthly approved spend, ${BARS.map((b) => `${b.month} ${formatINR(b.value).replace('.00', '')}`).join(', ')}`}>
        {BARS.map((b, i) => (
          <div key={b.month} className="flex h-full flex-1 flex-col justify-end">
            <m.div
              className="origin-bottom rounded-t-sm bg-primary"
              style={{ height: `${(b.value / MAX) * 100}%` }}
              initial={{ scaleY: 0.05 }}
              whileInView={{ scaleY: 1 }}
              viewport={{ once: true, amount: 0.6 }}
              transition={{ duration: 0.6, delay: i * 0.06, ease: [0.22, 1, 0.36, 1] }}
            />
          </div>
        ))}
      </div>
      <div className="num mt-1.5 flex gap-2 text-xs text-muted-foreground" aria-hidden="true">
        {BARS.map((b) => (
          <span key={b.month} className="flex-1 text-center">{b.month}</span>
        ))}
      </div>
    </section>
  )
}
