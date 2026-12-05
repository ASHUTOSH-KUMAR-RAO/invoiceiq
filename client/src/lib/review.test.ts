import { describe, expect, it } from 'vitest'
import { EMPTY_LINE, formatMoney, formatRupees, fromPaise, grandTotal, levelOf, lineAmount, recalc, toPaise, toPatch, type FormValues } from './review'

const blank = (): FormValues => ({
  vendor_name: '', vendor_gstin: '', vendor_address: '', buyer_name: '', buyer_gstin: '', invoice_number: '', place_of_supply: '', invoice_date: '', due_date: '',
  subtotal: '', cgst: '', sgst: '', igst: '', cess: '', discount: '', round_off: '', total: '', line_items: [],
})

describe('money', () => {
  it('parses Indian-formatted amounts to exact paise', () => {
    expect(toPaise('₹1,23,456.50')).toBe(12345650)
    expect(toPaise('0.1')).toBe(10)
    expect(toPaise('(40.00)')).toBe(-4000)
    expect(toPaise('abc')).toBeNull()
    expect(toPaise('')).toBeNull()
  })
  it('formats with Indian grouping', () => {
    expect(formatMoney('123456')).toBe('1,23,456.00')
    expect(formatMoney('12345678.5')).toBe('1,23,45,678.50')
    expect(formatMoney('oops')).toBe('oops')
    expect(formatRupees('1234.5')).toBe('₹1,234.50')
    expect(formatRupees(null)).toBe('—')
    expect(fromPaise(1)).toBe('0.01')
  })
})

describe('recalculation', () => {
  it('computes the row amount, subtotal and total', () => {
    const v = { ...blank(), cgst: '90.00', sgst: '90.00', line_items: [{ ...EMPTY_LINE, quantity: '10', unit_price: '100' }, { ...EMPTY_LINE, amount: '0.10' }] }
    expect(lineAmount(v.line_items[0])).toBe('1000.00')
    const r = recalc(v, 0)
    expect(r.line_items[0].amount).toBe('1,000.00')
    expect(r.subtotal).toBe('1,000.10')
    expect(r.total).toBe('1,180.10')
  })
  it('keeps the subtotal when there are no line amounts', () => {
    expect(recalc({ ...blank(), subtotal: '50.00' }).subtotal).toBe('50.00')
  })
  it('total = subtotal + taxes + cess - discount + round-off', () => {
    expect(grandTotal({ ...blank(), subtotal: '1000', cgst: '90', sgst: '90', cess: '10', discount: '100', round_off: '-0.40' })).toBe('1089.60')
    expect(grandTotal(blank())).toBeNull()
  })
})

describe('patch', () => {
  it('contains only what changed, with plain numbers', () => {
    const base = blank()
    const now = { ...base, invoice_number: ' INV-9 ', total: '1,180.00', vendor_name: '' }
    expect(toPatch(now, base)).toEqual({ invoice_number: 'INV-9', total: '1180.00' })
    expect(toPatch(base, base)).toEqual({})
  })
  it('clears a field with null and sends lines when they change', () => {
    const base = { ...blank(), cess: '5.00' }
    const now = { ...base, cess: '', line_items: [{ ...EMPTY_LINE, description: ' Bolts ', quantity: '2', unit_price: '1,000.00', amount: '2,000.00' }] }
    const p = toPatch(now, base)
    expect(p.cess).toBeNull()
    expect(p.line_items).toEqual([{ description: 'Bolts', hsn_sac: null, quantity: '2', unit: null, unit_price: '1000.00', tax_rate: null, amount: '2000.00' }])
  })
})

describe('confidence level', () => {
  it('maps confidence to a label, never colour alone', () => {
    expect(levelOf({ confidence: 0.95, source: 'AI' }, true)).toBe('high')
    expect(levelOf({ confidence: 0.7, source: 'AI' }, true)).toBe('medium')
    expect(levelOf({ confidence: 0.3, source: 'RULES' }, true)).toBe('low')
    expect(levelOf({ confidence: 1, source: 'USER' }, true)).toBe('confirmed')
    expect(levelOf(undefined, false)).toBe('missing')
  })
})
