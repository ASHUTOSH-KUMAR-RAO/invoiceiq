import { motion } from 'framer-motion'
import { useEffect, useId, useRef, useState } from 'react'
import { compactINR, rupees, type Overview } from '@/lib/reports'

/** Charts are one lazy chunk (SVG, no chart library). Every chart has a table alternative beside it. */
type Series = { key: string; label: string; color: string; hatched?: boolean }
type Band = { label: string; title: string; values: number[] }

const M = { top: 12, right: 8, bottom: 30, left: 56 }

function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)))
    ro.observe(el)
    setW(Math.floor(el.clientWidth))
    return () => ro.disconnect()
  }, [])
  return [ref, w] as const
}

/** 4 round ticks from 0 up to just past the max. */
function ticks(max: number): number[] {
  if (max <= 0) return [0, 1]
  const raw = max / 4
  const p = 10 ** Math.floor(Math.log10(raw))
  const step = ([1, 2, 2.5, 5, 10].find((s) => s * p >= raw) ?? 10) * p
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step)
}

const roundedTop = (x: number, y: number, w: number, h: number, r: number) => {
  const rr = Math.min(r, w / 2, h)
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`
}

function Legend({ series }: { series: Series[] }) {
  return (
    <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm" aria-label="Legend">
      {series.map((s) => (
        <li key={s.key} className="flex items-center gap-2">
          <svg width="14" height="14" aria-hidden="true">
            <rect width="14" height="14" rx="3" fill={s.hatched ? `url(#hatch-${s.key})` : s.color} stroke={s.color} strokeWidth="1.5" />
            {s.hatched && <Hatch id={`hatch-${s.key}`} color={s.color} />}
          </svg>
          {s.label}
        </li>
      ))}
    </ul>
  )
}
const Hatch = ({ id, color }: { id: string; color: string }) => (
  <defs>
    <pattern id={id} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <rect width="6" height="6" fill="var(--card)" />
      <line x1="0" y1="0" x2="0" y2="6" stroke={color} strokeWidth="3" />
    </pattern>
  </defs>
)

function ColumnChart({ bands, series, caption, height: H = 220, unit = rupees }: { bands: Band[]; series: Series[]; caption: string; height?: number; unit?: (n: number) => string }) {
  const [ref, width] = useWidth()
  const [hover, setHover] = useState<number | null>(null)
  const uid = useId()
  const max = Math.max(0, ...bands.map((b) => b.values.reduce((a, v) => a + v, 0)))
  const ys = ticks(max)
  const top = ys[ys.length - 1]
  const iw = Math.max(0, width - M.left - M.right)
  const ih = H - M.top - M.bottom
  const band = bands.length ? iw / bands.length : 0
  const bw = Math.min(40, band * 0.6)
  const y = (v: number) => M.top + ih - (top ? (v / top) * ih : 0)
  const hb = hover === null ? null : bands[hover]
  const empty = max === 0

  return (
    <div>
      <div ref={ref} className="relative" onMouseLeave={() => setHover(null)}>
        {width > 0 && (
          <svg width={width} height={H} role="img" aria-label={caption} className="block overflow-visible">
            {series.filter((s) => s.hatched).map((s) => (
              <Hatch key={s.key} id={`${uid}-${s.key}`} color={s.color} />
            ))}
            {ys.map((t) => (
              <g key={t}>
                <line x1={M.left} x2={width - M.right} y1={y(t)} y2={y(t)} stroke="var(--border)" strokeWidth="1" strokeDasharray={t === 0 ? undefined : '2 4'} />
                <text x={M.left - 8} y={y(t) + 4} textAnchor="end" fontSize="11" fill="var(--muted-foreground)" className="num">{compactINR(t)}</text>
              </g>
            ))}
            {bands.map((b, i) => {
              const x = M.left + band * i + (band - bw) / 2
              let acc = 0
              const segs = b.values.map((v, k) => {
                const y0 = y(acc + v)
                const h = Math.max(0, y(acc) - y0 - (k > 0 && v > 0 ? 2 : 0)) // 2px surface gap between stacked fills
                acc += v
                return { v, y0, h, s: series[k], last: false }
              })
              const lastIdx = segs.map((s) => s.v > 0).lastIndexOf(true)
              return (
                <motion.g key={b.label} initial={{ scaleY: 0 }} animate={{ scaleY: 1 }} transition={{ duration: 0.5, delay: i * 0.04, ease: 'easeOut' }} style={{ transformOrigin: `${x}px ${y(0)}px` }} opacity={hover === null || hover === i ? 1 : 0.55}>
                  {segs.map((s, k) =>
                    s.v > 0 ? (
                      <path key={s.s.key} d={k === lastIdx ? roundedTop(x, s.y0, bw, s.h, 4) : `M${x},${s.y0}h${bw}v${s.h}h${-bw}Z`} fill={s.s.hatched ? `url(#${uid}-${s.s.key})` : s.s.color} stroke={s.s.hatched ? s.s.color : undefined} strokeWidth={s.s.hatched ? 1.5 : 0} />
                    ) : null,
                  )}
                </motion.g>
              )
            })}
            {bands.map((b, i) => (
              <text key={b.label} x={M.left + band * i + band / 2} y={H - 8} textAnchor="middle" fontSize="11" fill="var(--muted-foreground)">{b.label}</text>
            ))}
            {bands.map((b, i) => (
              <rect key={b.label} x={M.left + band * i} y={M.top} width={band} height={ih} fill="transparent" className="cursor-pointer" onMouseEnter={() => setHover(i)} onMouseMove={() => setHover(i)} />
            ))}
          </svg>
        )}
        {empty && <p className="pointer-events-none absolute inset-x-0 top-1/3 text-center text-sm text-muted-foreground">Nothing to show for this range yet.</p>}
        {hb && hover !== null && (
          <div role="presentation" className="pointer-events-none absolute z-10 w-max max-w-56 rounded-md border bg-card px-3 py-2 text-sm shadow-md" style={{ left: Math.min(Math.max(M.left + band * hover + band / 2, 70), Math.max(70, width - 70)), top: 0, transform: 'translate(-50%, -100%)' }}>
            <p className="font-medium">{hb.title}</p>
            {series.map((s, k) => (
              <p key={s.key} className="num flex items-center justify-between gap-4 text-muted-foreground">
                <span>{s.label}</span>
                <span className="text-foreground">{unit(hb.values[k])}</span>
              </p>
            ))}
          </div>
        )}
      </div>
      {series.length > 1 && <Legend series={series} />}
      <details className="mt-3 text-sm">
        <summary className="flex h-11 cursor-pointer items-center font-medium underline-offset-4 hover:underline">View as table</summary>
        <div className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-ring" role="region" aria-label={`${caption}, table`} tabIndex={0}>
          <table className="w-full text-left">
            <caption className="sr-only">{caption}</caption>
            <thead>
              <tr className="border-b text-muted-foreground">
                <th scope="col" className="py-2 pr-4 font-medium">Period</th>
                {series.map((s) => (
                  <th key={s.key} scope="col" className="py-2 pr-4 text-right font-medium">{s.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {bands.map((b) => (
                <tr key={b.label} className="border-b last:border-0">
                  <th scope="row" className="py-2 pr-4 font-normal">{b.title}</th>
                  {b.values.map((v, k) => (
                    <td key={series[k].key} className="num py-2 pr-4 text-right">{unit(v)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  )
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const SHORT = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' })

export function SpendChart({ data }: { data: Overview['spend_over_time'] }) {
  const bands = data.map((m) => {
    const [y, mo] = m.month.split('-')
    return { label: `${MONTHS[Number(mo) - 1]}${data.length > 12 ? ` ’${y.slice(2)}` : ''}`, title: `${MONTHS[Number(mo) - 1]} ${y}`, values: [Number(m.amount)] }
  })
  return <ColumnChart bands={bands} series={[{ key: 'spend', label: 'Spend (approved + paid)', color: 'var(--primary)' }]} caption={`Monthly spend, ${bands.length} months`} height={380} />
}

export function UpcomingChart({ data }: { data: Overview['upcoming'] }) {
  const bands = data.map((w) => {
    const range = `${SHORT.format(new Date(w.start))} – ${SHORT.format(new Date(w.end))}`
    return { label: SHORT.format(new Date(w.start)), title: range, values: [Number(w.approved), Number(w.pending)] }
  })
  return (
    <ColumnChart
      bands={bands}
      series={[
        { key: 'approved', label: 'Approved, ready to pay', color: 'var(--primary)' },
        { key: 'pending', label: 'Still in approval', color: 'var(--st-pending-fg)', hatched: true },
      ]}
      caption="Payments due in the next 30 days, by week"
    />
  )
}
