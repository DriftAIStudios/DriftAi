/** $1,234.50, with cents only where they help. */
export const usd = (x: number, cents = 2) =>
  `${x < 0 && Number(x.toFixed(cents)) !== 0 ? '−' : ''}$${Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: cents, maximumFractionDigits: cents })}`
export const signed = (x: number, show: (n: number) => string = String) => (x > 0 ? '+' : x < 0 ? '−' : '') + show(Math.abs(x))
