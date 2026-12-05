import { animate, AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { useEffect, useRef, useState } from 'react'
import { StatusBadge, type InvoiceStatus } from '@/components/ui/badge'
import { formatAmount } from '@/lib/format'

const ENTRIES: { date: string; vendor: string; no: string; amount: number; status: InvoiceStatus }[] = [
  { date: '12 Nov', vendor: 'Sharma Office Supplies', no: 'INV-0418', amount: 20414, status: 'approved' },
  { date: '13 Nov', vendor: 'Kaveri Logistics', no: 'KL/2291', amount: 48250, status: 'pending' },
  { date: '14 Nov', vendor: 'Bright Print Works', no: 'BP-7731', amount: 9440, status: 'paid' },
  { date: '15 Nov', vendor: 'Nilgiri Power Co.', no: 'EB-90412', amount: 132800, status: 'review' },
  { date: '16 Nov', vendor: 'Sharma Office Supplies', no: 'INV-0419', amount: 20414, status: 'duplicate' },
  { date: '17 Nov', vendor: 'Tara Cloud Services', no: 'TC-5520', amount: 75000, status: 'approved' },
]
const VISIBLE = 4

function Total({ value }: { value: number }) {
  const [shown, setShown] = useState(value)
  const from = useRef(value)
  useEffect(() => {
    const controls = animate(from.current, value, { duration: 0.8, ease: 'easeOut', onUpdate: (v) => setShown(v) })
    from.current = value
    return () => controls.stop()
  }, [value])
  return <span className="num text-2xl font-semibold">₹{formatAmount(Math.round(shown))}</span>
}

/** Decorative: entries post into a ledger one at a time while the total counts up. */
export function LedgerVisual() {
  const [n, setN] = useState(0)
  const reduced = useReducedMotion()

  useEffect(() => {
    const t = setInterval(() => setN((v) => v + 1), 2400)
    return () => clearInterval(t)
  }, [])

  const rows = Array.from({ length: VISIBLE }, (_, k) => n + VISIBLE - 1 - k) // newest first
  const total = rows.reduce((s, i) => s + ENTRIES[i % ENTRIES.length].amount, 0)

  return (
    <div aria-hidden="true" className="sheet w-full max-w-lg">
      <div className="flex items-center justify-between border-b px-5 py-3 text-sm text-muted-foreground">
        <span>Ledger</span>
        <span className="num">Nov 2026</span>
      </div>
      <ul className="min-h-[19.5rem] divide-y overflow-hidden">
        <AnimatePresence initial={false} mode="popLayout">
          {rows.map((i) => {
            const e = ENTRIES[i % ENTRIES.length]
            return (
              <motion.li
                key={i}
                layout
                initial={{ opacity: 0, y: reduced ? -6 : -28 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
                className="grid grid-cols-[3.5rem_1fr_auto] items-center gap-x-4 px-5 py-3.5"
              >
                <span className="num text-xs text-muted-foreground">{e.date}</span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{e.vendor}</p>
                  <p className="num text-xs text-muted-foreground">{e.no}</p>
                </div>
                <div className="flex flex-col items-end gap-1.5">
                  <span className="num text-sm">{formatAmount(e.amount)}</span>
                  <StatusBadge status={e.status} />
                </div>
              </motion.li>
            )
          })}
        </AnimatePresence>
      </ul>
      <div className="flex items-baseline justify-between border-t bg-muted/50 px-5 py-4">
        <span className="text-sm text-muted-foreground">On this page</span>
        <Total value={total} />
      </div>
    </div>
  )
}
