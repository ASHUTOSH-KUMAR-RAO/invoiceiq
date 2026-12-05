import { formatAmount, formatINR } from './format'

describe('formatINR', () => {
  it('uses Indian digit grouping', () => {
    expect(formatINR(123456)).toBe('₹1,23,456.00')
    expect(formatINR(20414)).toBe('₹20,414.00')
    expect(formatINR(12345678.5)).toBe('₹1,23,45,678.50')
  })
  it('formatAmount drops the symbol', () => {
    expect(formatAmount(1557)).toBe('1,557.00')
  })
})
