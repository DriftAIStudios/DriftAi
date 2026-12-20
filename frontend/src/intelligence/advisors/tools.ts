/**
 * Small, pure, trusted business calculations. Each result carries provenance back to the exact
 * inputs it used. The model may explain these numbers; it can never override them.
 */
import { add, cents, dec, mul, sub, usd, plain, type Dec } from './decimal.ts'

export type FactSource = 'user_supplied' | 'fictional_example'

export interface UnitEconomicsInput {
  units: string
  price: string
  variableCostPerUnit: string
  fixedCost: string
  source: FactSource
}

export interface Figure {
  key: string
  label: string
  value: string
  formula: string
}

export interface ToolResult {
  tool: 'unit_economics' | 'compare'
  inputs: Record<string, string>
  source: FactSource
  figures: Figure[]
}

export function unitEconomics(i: UnitEconomicsInput): ToolResult {
  const units = dec(i.units)
  const price = dec(i.price)
  const vc = dec(i.variableCostPerUnit)
  const fixed = dec(i.fixedCost)
  if (units < 0n || price < 0n || vc < 0n || fixed < 0n) throw new Error('inputs must not be negative')
  const revenue = cents(mul(units, price))
  const variable = cents(mul(units, vc))
  const profit = cents(sub(sub(revenue, variable), fixed))
  const marginPerUnit = cents(sub(price, vc))
  const breakEven: Dec | null = marginPerUnit > 0n ? ceilDiv(fixed, marginPerUnit) : null
  const figures: Figure[] = [
    { key: 'revenue', label: 'Revenue', value: usd(revenue), formula: `${plain(units)} × ${usd(price)}` },
    { key: 'variable', label: 'Variable costs', value: usd(variable), formula: `${plain(units)} × ${usd(vc)}` },
    { key: 'fixed', label: 'Fixed costs', value: usd(fixed), formula: 'as given' },
    { key: 'profit', label: 'Profit', value: usd(profit), formula: `${usd(revenue)} − ${usd(variable)} − ${usd(fixed)}` },
    { key: 'margin_per_unit', label: 'Contribution per unit', value: usd(marginPerUnit), formula: `${usd(price)} − ${usd(vc)}` },
    {
      key: 'break_even_units',
      label: 'Break-even units',
      value: breakEven === null ? 'N/A (selling at or below variable cost)' : plain(breakEven),
      formula: breakEven === null ? 'contribution per unit ≤ 0' : `${usd(fixed)} ÷ ${usd(marginPerUnit)}, rounded up`,
    },
  ]
  return { tool: 'unit_economics', inputs: { units: i.units, price: i.price, variableCostPerUnit: i.variableCostPerUnit, fixedCost: i.fixedCost }, source: i.source, figures }
}

function ceilDiv(a: Dec, b: Dec): Dec {
  // a and b are scaled the same way; the quotient is a plain count.
  const q = a / b
  const whole = q * 1_000_000n
  return a % b === 0n ? whole : whole + 1_000_000n
}

/** Direct comparison B − A. This is NOT the Drift Gap (which needs the engine's optimal price). */
export function compare(a: string, b: string, unit: string, source: FactSource): ToolResult {
  const A = dec(a)
  const B = dec(b)
  const diff = cents(sub(B, A))
  const pct = A === 0n ? null : (Number(sub(B, A)) / Number(A)) * 100
  return {
    tool: 'compare',
    inputs: { a, b },
    source,
    figures: [
      { key: 'difference', label: `Difference${unit ? ` (${unit})` : ''}`, value: usd(diff), formula: `${usd(B)} − ${usd(A)}` },
      ...(pct === null ? [] : [{ key: 'percent', label: 'Change', value: `${pct.toFixed(1)}%`, formula: `difference ÷ ${usd(A)}` }]),
    ],
  }
}

export function sumMoney(values: string[]): string {
  return usd(values.map(v => dec(v)).reduce(add, 0n))
}
