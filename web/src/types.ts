export type ScenarioId = 'cafe' | 'supply' | 'runway'

export interface Levers {
  price: number
  adSpend: number
  wage: number
}

export interface CurvePoint {
  price: number
  profit: number
}

/** A price where one more barista is needed. Just below it the shop pays for `staffBelow`, just above it for `staffAbove`. */
export interface Cliff {
  price: number
  staffBelow: number
  staffAbove: number
  /** Daily profit lost by dropping the price just past this point. */
  drop: number
}

export interface Runway {
  endCash: number
  /** First day cash goes below zero, or null if it lasts the whole period. */
  brokeOnDay: number | null
  dailyGrowth: number
}

export interface SimulateRequest {
  scenario: ScenarioId
  levers: Levers
}

export interface Simulation {
  scenario: ScenarioId
  levers: Levers
  profit: number
  cups: number
  baristas: number
  optimal: { price: number; profit: number; cups: number; baristas: number }
  /** Current profit minus optimal profit. Zero or negative. */
  driftGap: number
  curve: CurvePoint[]
  cliffs: Cliff[]
  /** Supply Shock only: the curve before costs jumped. */
  curveBefore: CurvePoint[] | null
  /** Compound Runway only. */
  runway: Runway | null
}

export interface Move {
  scenario: ScenarioId
  levers: Levers
  profit: number
  driftGap: number
  at: number
}

export type Category =
  | 'At the Peak'
  | 'Labor Step Cliff'
  | 'Overpriced'
  | 'Underpriced'
  | 'Ad Overspend'
  | 'Ad Underspend'
  | 'Cost Not Passed On'
  | 'Growth Squeeze'

export interface DiagnoseRequest extends SimulateRequest {
  history: { levers: Levers; profit: number }[]
}

export interface Diagnosis {
  category: Category
  headline: string
  explanation: string
  nextMove: { text: string; levers: Levers; expectedProfit: number }
  /** Who wrote it: Claude through the API, or the built-in rules. */
  source: 'claude' | 'rules'
}
