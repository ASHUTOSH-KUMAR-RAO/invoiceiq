import { describe, expect, it } from 'vitest'
import { compactINR, filterParams, hoursText, lastMonth, presetRange, trend, viewToFilters } from './reports'
import { NO_FILTERS } from './invoices'

describe('reports helpers', () => {
  it('abbreviates rupees the Indian way', () => {
    expect(compactINR(0)).toBe('₹0')
    expect(compactINR(1500)).toBe('₹1.5K')
    expect(compactINR(250000)).toBe('₹2.5L')
    expect(compactINR(32000000)).toBe('₹3.2Cr')
    expect(compactINR(-100000)).toBe('-₹1L')
  })
  it('computes the trend and refuses to divide by zero', () => {
    expect(trend('150.00', '100.00')).toBe(50)
    expect(trend('50', '100')).toBe(-50)
    expect(trend('10', '0')).toBeNull()
  })
  it('writes durations readably', () => {
    expect(hoursText(null)).toBe('—')
    expect(hoursText(0.25)).toBe('15 min')
    expect(hoursText(20)).toBe('20 h')
    expect(hoursText(72)).toBe('3 days')
  })
  it('builds date presets, with the Indian financial year starting 1 April', () => {
    const now = new Date(2026, 11, 14)
    expect(presetRange('this-month', now)).toEqual({ from: '2026-12-01', to: '2026-12-14' })
    expect(presetRange('6-months', now)).toEqual({ from: '2026-07-01', to: '2026-12-14' })
    expect(presetRange('fy', now).from).toBe('2026-04-01')
    expect(presetRange('fy', new Date(2027, 1, 10)).from).toBe('2026-04-01')
    expect(lastMonth(new Date(2026, 0, 5))).toBe('2025-12')
  })
  it('turns list filters into export params and saved views back into filters', () => {
    expect(filterParams({ ...NO_FILTERS, status: 'APPROVED', min: '100', q: ' acme ' }).toString()).toBe('status=APPROVED&q=acme&min_amount=100')
    const f = viewToFilters({ id: '1', name: 'x', created_at: '', filters: { status: 'PAID', due: 'overdue', date_from: '2026-04-01' } })
    expect(f).toMatchObject({ status: 'PAID', due: 'overdue', from: '2026-04-01', vendor: '', q: '' })
  })
})
