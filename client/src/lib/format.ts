const inr = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

/** 123456 → ₹1,23,456.00 (Indian digit grouping). */
export const formatINR = (amount: number) => inr.format(amount)

/** Same grouping without the symbol, for table columns. */
export const formatAmount = (amount: number) => inr.format(amount).replace('₹', '').trim()

const date = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
export const formatDate = (d: Date | string) => date.format(new Date(d))
