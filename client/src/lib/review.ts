/** Pure helpers for the review form: money in rupee strings, exact to the paisa. */
import type { InvoiceDetail } from './invoices'

export const MONEY_FIELDS = ['subtotal', 'cgst', 'sgst', 'igst', 'cess', 'discount', 'round_off', 'total'] as const
export const TEXT_FIELDS = ['vendor_name', 'vendor_gstin', 'vendor_address', 'buyer_name', 'buyer_gstin', 'invoice_number', 'place_of_supply'] as const
export const DATE_FIELDS = ['invoice_date', 'due_date'] as const
export type MoneyField = (typeof MONEY_FIELDS)[number]
export type FieldName = (typeof TEXT_FIELDS)[number] | (typeof DATE_FIELDS)[number] | MoneyField

export type LineForm = { description: string; hsn_sac: string; quantity: string; unit: string; unit_price: string; tax_rate: string; amount: string }
export type FormValues = Record<FieldName, string> & { line_items: LineForm[] }
export const EMPTY_LINE: LineForm = { description: '', hsn_sac: '', quantity: '', unit: '', unit_price: '', tax_rate: '', amount: '' }

/** "₹1,23,456.50" -> 12345650 paise. null when it isn't a number. */
export function toPaise(s: string | null | undefined): number | null {
  if (s == null) return null
  const clean = s.replace(/[₹,\s]/g, '').replace(/^\((.*)\)$/, '-$1')
  if (clean === '' || !/^-?\d*\.?\d+$|^-?\d+\.?$/.test(clean)) return null
  return Math.round(Number(clean) * 100)
}
export const fromPaise = (p: number): string => (p / 100).toFixed(2)

const group = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** "123456.5" -> "1,23,456.50" (unchanged when it isn't a number, so typing is never destroyed). */
export function formatMoney(s: string): string {
  const p = toPaise(s)
  return p == null ? s : group.format(p / 100)
}
export const formatRupees = (s: string | null | undefined): string => {
  const p = toPaise(s)
  return p == null ? '—' : `₹${group.format(p / 100)}`
}

const num = (s: string): number | null => {
  const clean = s.replace(/,/g, '').trim()
  return clean !== '' && Number.isFinite(Number(clean)) ? Number(clean) : null
}

/** Line amount = quantity x unit price, to the paisa. */
export function lineAmount(l: LineForm): string | null {
  const q = num(l.quantity)
  const p = num(l.unit_price)
  return q == null || p == null ? null : fromPaise(Math.round(q * p * 100))
}

/** subtotal + taxes + cess - discount + round-off, in paise. Missing parts count as zero. */
export function grandTotal(v: Pick<FormValues, MoneyField>): string | null {
  const sub = toPaise(v.subtotal)
  if (sub == null) return null
  const g = (k: MoneyField) => toPaise(v[k]) ?? 0
  return fromPaise(sub + g('cgst') + g('sgst') + g('igst') + g('cess') - g('discount') + g('round_off'))
}

/** After a line edit: recompute that row's amount, the subtotal, and the total. */
export function recalc(v: FormValues, changedRow?: number): Pick<FormValues, 'line_items' | 'subtotal' | 'total'> {
  const lines = v.line_items.map((l, i) => {
    const amt = i === changedRow ? lineAmount(l) : null
    return amt == null ? l : { ...l, amount: formatMoney(amt) }
  })
  const paise = lines.map((l) => toPaise(l.amount)).filter((p): p is number => p != null)
  const subtotal = paise.length ? formatMoney(fromPaise(paise.reduce((a, b) => a + b, 0))) : v.subtotal
  const total = grandTotal({ ...v, subtotal })
  return { line_items: lines, subtotal, total: total == null ? v.total : formatMoney(total) }
}

export function fromInvoice(inv: InvoiceDetail): FormValues {
  const out = { line_items: inv.line_items.map((l) => ({
    description: l.description, hsn_sac: l.hsn_sac ?? '', quantity: l.quantity == null ? '' : String(Number(l.quantity)), unit: l.unit ?? '',
    unit_price: l.unit_price == null ? '' : formatMoney(String(Number(l.unit_price))), tax_rate: l.tax_rate == null ? '' : String(Number(l.tax_rate)),
    amount: l.amount == null ? '' : formatMoney(l.amount),
  })) } as FormValues
  for (const k of [...TEXT_FIELDS, ...DATE_FIELDS]) out[k] = inv[k] ?? ''
  for (const k of MONEY_FIELDS) out[k] = inv[k] == null ? '' : formatMoney(inv[k])
  return out
}

export type Patch = Partial<Record<FieldName, string | null>> & { line_items?: Record<string, string | null>[] }

const orNull = (s: string) => (s.trim() === '' ? null : s.trim())
const plain = (s: string) => orNull(s.replace(/,/g, ''))

/** Only what changed, shaped for PATCH /invoices/{id}. */
export function toPatch(now: FormValues, base: FormValues): Patch {
  const patch: Patch = {}
  for (const k of [...TEXT_FIELDS, ...DATE_FIELDS]) if (now[k] !== base[k]) patch[k] = orNull(now[k])
  for (const k of MONEY_FIELDS) if (now[k] !== base[k]) patch[k] = plain(now[k])
  if (JSON.stringify(now.line_items) !== JSON.stringify(base.line_items)) {
    patch.line_items = now.line_items.map((l) => ({
      description: l.description.trim(), hsn_sac: orNull(l.hsn_sac), quantity: plain(l.quantity), unit: orNull(l.unit),
      unit_price: plain(l.unit_price), tax_rate: plain(l.tax_rate), amount: plain(l.amount),
    }))
  }
  return patch
}
export const isEmptyPatch = (p: Patch) => Object.keys(p).length === 0

export type Level = 'high' | 'medium' | 'low' | 'confirmed' | 'missing'
export const LOW = 0.6
export const HIGH = 0.85
export function levelOf(meta: { confidence: number; source: string } | undefined, hasValue: boolean): Level {
  if (!hasValue) return 'missing'
  if (!meta) return 'medium'
  if (meta.source === 'USER') return 'confirmed'
  return meta.confidence >= HIGH ? 'high' : meta.confidence >= LOW ? 'medium' : 'low'
}
