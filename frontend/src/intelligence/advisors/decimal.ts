/**
 * Exact decimal money math on scaled BigInts (6 decimal places). No floats, no eval.
 * Rounding to cents uses banker's rounding (half-even), matching the app's existing engines.
 */
const SCALE = 1_000_000n
const DIGITS = 6

export type Dec = bigint

export function dec(text: string | number): Dec {
  const s = typeof text === 'number' ? numberToPlain(text) : text.replace(/[$,\s]/g, '')
  const m = /^(-)?(\d+)(?:\.(\d+))?$/.exec(s)
  if (!m) throw new Error(`not a plain decimal: ${JSON.stringify(text)}`)
  const frac = (m[3] ?? '').slice(0, DIGITS).padEnd(DIGITS, '0')
  const v = BigInt(m[2]) * SCALE + BigInt(frac)
  return m[1] ? -v : v
}

function numberToPlain(n: number): string {
  if (!Number.isFinite(n)) throw new Error('not finite')
  return n.toFixed(DIGITS)
}

export const add = (a: Dec, b: Dec): Dec => a + b
export const sub = (a: Dec, b: Dec): Dec => a - b

function divRoundHalfEven(n: bigint, d: bigint): bigint {
  const neg = n < 0n !== d < 0n
  const an = n < 0n ? -n : n
  const ad = d < 0n ? -d : d
  let q = an / ad
  const r = an % ad
  if (r * 2n > ad || (r * 2n === ad && q % 2n === 1n)) q += 1n
  return neg ? -q : q
}

export function mul(a: Dec, b: Dec): Dec {
  return divRoundHalfEven(a * b, SCALE)
}

/** Round to cents, half-even. */
export function cents(a: Dec): Dec {
  return divRoundHalfEven(a, 10_000n) * 10_000n
}

export function toFixed2(a: Dec): string {
  const c = divRoundHalfEven(a, 10_000n)
  const neg = c < 0n
  const abs = neg ? -c : c
  const whole = abs / 100n
  const frac = (abs % 100n).toString().padStart(2, '0')
  return `${neg ? '-' : ''}${whole}.${frac}`
}

export function usd(a: Dec): string {
  const s = toFixed2(a)
  const neg = s.startsWith('-')
  const [w, f] = (neg ? s.slice(1) : s).split('.')
  return `${neg ? '-' : ''}$${w.replace(/\B(?=(\d{3})+$)/g, ',')}.${f}`
}

export function plain(a: Dec): string {
  const neg = a < 0n
  const abs = neg ? -a : a
  const whole = abs / SCALE
  const frac = (abs % SCALE).toString().padStart(DIGITS, '0').replace(/0+$/, '')
  return `${neg ? '-' : ''}${whole}${frac ? `.${frac}` : ''}`
}
