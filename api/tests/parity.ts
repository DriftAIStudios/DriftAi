// Prints the browser engine's answers as JSON, for test_engine.py to compare with Python's.
import { diagnose, simulate } from '../../web/src/fallbackEngine'
import type { Levers, ScenarioId } from '../../web/src/types'

declare const process: { argv: string[] }
const cases = JSON.parse(process.argv[2]) as [ScenarioId, Levers][]
console.log(JSON.stringify(cases.map(([s, l]) => ({ sim: simulate(s, l), coach: diagnose(s, l) }))))
