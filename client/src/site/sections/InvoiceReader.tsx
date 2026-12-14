import { m, useInView, useReducedMotion } from 'framer-motion'
import { CircleCheck, FileText, RotateCcw } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { StatusBadge } from '@/components/ui/badge'
import { formatAmount } from '@/lib/format'

const ITEMS = [
  { name: 'A4 copier paper, 500 sheets', qty: 20, rate: 285 },
  { name: 'Toner cartridge 85A', qty: 3, rate: 3450 },
  { name: 'Courier and handling', qty: 1, rate: 1250 },
]
const SUBTOTAL = ITEMS.reduce((s, i) => s + i.qty * i.rate, 0) // 17,300
const GST = SUBTOTAL * 0.09 // 1,557 each for CGST and SGST
const TOTAL = SUBTOTAL + GST * 2 // 20,414
const FIELD_COUNT = 11
const CHECKS = ['GSTIN check digit is valid', 'Same state (27), so CGST + SGST apply', `Line items add up to ₹${formatAmount(SUBTOTAL)}`, 'No duplicate invoice found']

/** Value slot: a ruled dash until its turn, then the value is wiped in like ink. */
function Fill({ i, filled, children, className = '' }: { i: number; filled: number; children: ReactNode; className?: string }) {
  const on = filled > i
  return (
    <span className={`relative inline-block min-h-[1.5em] ${className}`}>
      <span aria-hidden="true" className={`absolute inset-x-0 bottom-1 border-b border-dashed border-input transition-opacity ${on ? 'opacity-0' : 'opacity-100'}`} />
      <m.span
        className="inline-block"
        initial={false}
        animate={on ? { clipPath: 'inset(0 0% 0 0)', opacity: 1 } : { clipPath: 'inset(0 100% 0 0)', opacity: 0 }}
        transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
      >
        {children}
      </m.span>
    </span>
  )
}

const Label = ({ children }: { children: ReactNode }) => <dt className="text-xs text-muted-foreground">{children}</dt>

/** The hero moment: a scan line walks down an invoice and each field is inked in as it is read. */
export function InvoiceReader() {
  const [filled, setFilled] = useState(0)
  const [done, setDone] = useState(false)
  const [lineY, setLineY] = useState<number | null>(null)
  const [run, setRun] = useState(0)
  const reduced = useReducedMotion()
  const root = useRef<HTMLElement>(null)
  const inView = useInView(root, { once: true, amount: 0.25 })
  const rows = useRef<(HTMLElement | null)[]>([])
  const setRow = (i: number) => (el: HTMLElement | null) => {
    rows.current[i] = el
  }

  const started = useRef(false)
  const timers = useRef<number[]>([])
  const play = useCallback(() => {
    timers.current.forEach(clearTimeout)
    timers.current = []
    setFilled(0)
    setDone(false)
    setLineY(null)
    // Reduced motion keeps the motion, just shorter and without the glow.
    const step = reduced ? 220 : 340
    const at = (ms: number, fn: () => void) => void timers.current.push(window.setTimeout(fn, ms))
    const top = (i: number) => {
      const el = rows.current[i]
      return el ? el.offsetTop + el.offsetHeight / 2 : 0
    }
    for (let i = 0; i < FIELD_COUNT; i++) {
      at(500 + i * step, () => setLineY(top(i)))
      at(500 + i * step + step * 0.55, () => setFilled(i + 1))
    }
    at(500 + FIELD_COUNT * step + 200, () => {
      setLineY(null)
      setDone(true)
    })
  }, [reduced])

  useEffect(() => {
    if (!inView) return
    started.current = true
    play()
    return () => timers.current.forEach(clearTimeout)
  }, [inView, play, run])

  return (
    <section ref={root} id="reading" aria-label="Example of an invoice being read" className="sheet relative overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b px-5 py-3.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="num truncate text-sm">sharma-office-supplies.pdf</span>
        </div>
        {done ? (
          <StatusBadge status="pending" />
        ) : (
          <span className="num text-xs text-muted-foreground" role="status">
            Reading {Math.round((filled / FIELD_COUNT) * 100)}%
          </span>
        )}
      </div>

      <div className="relative px-5 py-5">
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-x-0 top-0 z-10 h-0.5 bg-primary transition-[transform,opacity] ease-out ${reduced ? 'duration-200' : 'shadow-[0_0_10px_var(--primary)] duration-300'}`}
          style={{ transform: `translateY(${lineY ?? 0}px)`, opacity: lineY == null ? 0 : 1 }}
        />

        <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
          <div ref={setRow(0)} className="sm:col-span-2">
            <Label>Vendor</Label>
            <dd className="font-display text-xl font-semibold leading-tight">
              <Fill i={0} filled={filled}>Sharma Office Supplies Pvt Ltd</Fill>
            </dd>
          </div>
          <div ref={setRow(1)}>
            <Label>GSTIN</Label>
            <dd className="num text-sm"><Fill i={1} filled={filled}>27AAPFU0939F1ZV</Fill></dd>
          </div>
          <div ref={setRow(2)}>
            <Label>Invoice number</Label>
            <dd className="num text-sm"><Fill i={2} filled={filled}>INV-2026-0418</Fill></dd>
          </div>
          <div ref={setRow(3)}>
            <Label>Invoice date</Label>
            <dd className="num text-sm"><Fill i={3} filled={filled}>12 Nov 2026</Fill></dd>
          </div>
        </dl>

        <ul className="mt-5 divide-y border-y" aria-label="Line items">
          {ITEMS.map((it, k) => (
            <li key={it.name} ref={setRow(4 + k)} className="flex items-start justify-between gap-4 py-2.5">
              <div className="min-w-0">
                <Fill i={4 + k} filled={filled} className="max-w-full"><span className="block truncate text-sm">{it.name}</span></Fill>
                <div className="num text-xs text-muted-foreground">
                  <Fill i={4 + k} filled={filled}>{it.qty} × {formatAmount(it.rate)}</Fill>
                </div>
              </div>
              <span className="num text-sm"><Fill i={4 + k} filled={filled}>{formatAmount(it.qty * it.rate)}</Fill></span>
            </li>
          ))}
        </ul>

        <dl className="mt-4 ml-auto grid max-w-64 grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 text-sm">
          <dt ref={setRow(7)} className="text-muted-foreground">Subtotal</dt>
          <dd className="num text-right"><Fill i={7} filled={filled}>{formatAmount(SUBTOTAL)}</Fill></dd>
          <dt ref={setRow(8)} className="text-muted-foreground">CGST 9%</dt>
          <dd className="num text-right"><Fill i={8} filled={filled}>{formatAmount(GST)}</Fill></dd>
          <dt ref={setRow(9)} className="text-muted-foreground">SGST 9%</dt>
          <dd className="num text-right"><Fill i={9} filled={filled}>{formatAmount(GST)}</Fill></dd>
          <dt ref={setRow(10)} className="border-t pt-2 font-semibold">Total</dt>
          <dd className="num border-t pt-2 text-right text-lg font-semibold"><Fill i={10} filled={filled}>₹{formatAmount(TOTAL)}</Fill></dd>
        </dl>
      </div>

      <div className="flex items-end justify-between gap-3 border-t bg-muted/50 px-5 py-4">
        <ul className="space-y-1.5 text-sm" aria-label="Validation checks">
          {CHECKS.map((c, k) => (
            <m.li
              key={c}
              initial={false}
              animate={{ opacity: done ? 1 : 0.4 }}
              transition={{ duration: 0.4, delay: done ? k * 0.2 : 0 }}
              className="flex items-start gap-2"
            >
              <CircleCheck className={`mt-0.5 size-4 shrink-0 ${done ? 'text-primary' : 'text-muted-foreground'}`} aria-hidden="true" />
              {c}
            </m.li>
          ))}
        </ul>
        <Button variant="ghost" size="sm" onClick={() => setRun((n) => n + 1)} aria-label="Read this invoice again">
          <RotateCcw /> Replay
        </Button>
      </div>
    </section>
  )
}
