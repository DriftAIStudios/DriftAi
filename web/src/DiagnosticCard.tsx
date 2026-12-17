import { ArrowRight, ChevronDown, Sparkles } from 'lucide-react'
import { usd } from './fallbackEngine'
import type { Diagnosis, Levers, Move } from './types'
import { gapTone, Pill, toneText } from './ui'

export interface Reading { diagnosis: Diagnosis; note: string | null; levers: Levers; profit: number; driftGap: number }

interface Props {
  reading: Reading | null
  thinking: boolean
  stale: boolean
  moves: Move[]
  onApply: (levers: Levers) => void
}

const leverLine = (l: Levers) => `${usd(l.price, 2)} a cup, ${usd(l.adSpend)} ads, ${usd(l.wage, 2)} wage`
const same = (a: Levers, b: Levers) => a.price === b.price && a.adSpend === b.adSpend && a.wage === b.wage

export default function DiagnosticCard({ reading, thinking, stale, moves, onApply }: Props) {
  const d = reading?.diagnosis
  const change = reading ? reading.diagnosis.nextMove.expectedProfit - reading.profit : 0
  return (
    <section aria-label="Coach" className="relative rounded-xl border border-line bg-panel">
      <div className="pointer-events-none absolute inset-x-10 -top-px h-px bg-gradient-to-r from-transparent via-you to-transparent" />
      <div className="p-5 sm:p-7" aria-live="polite" aria-busy={thinking}>
        {!d && (
          <div className="flex items-start gap-3">
            <Sparkles size={18} className="mt-0.5 shrink-0 text-soft" aria-hidden />
            <div>
              <h2 className="text-[17px] font-medium">{thinking ? 'Reading your move' : 'Ask why the gap is there'}</h2>
              <p className="mt-1 max-w-[60ch] text-[15px] leading-relaxed text-soft">
                {thinking ? 'Comparing your price, ads and staffing with the best the shop could do.' : 'Set a price, then press Diagnose my move. The coach names the mistake and gives you one thing to try.'}
              </p>
            </div>
          </div>
        )}

        {d && reading && (
          <div key={d.headline + d.explanation} className={`rise grid gap-6 transition-opacity lg:grid-cols-[1fr_360px] lg:gap-12 ${thinking ? 'opacity-50' : ''}`}>
            <div>
              <Pill tone={gapTone(reading.driftGap)}>{d.category}</Pill>
              <h2 className="mt-4 text-balance text-[26px] font-medium leading-[1.15] tracking-[-0.025em] sm:text-[32px]">{d.headline}</h2>
              <p className="mt-3 max-w-[62ch] text-[15px] leading-relaxed text-soft">{d.explanation}</p>
              <p className="mt-4 text-[13px] text-faint">
                {d.source === 'claude' ? 'Written by Claude' : 'Built-in coach'}, about {leverLine(reading.levers)}.{stale && ' You have moved since.'}
              </p>
              {reading.note && <p className="mt-1 text-[13px] text-warn">{reading.note} The built-in coach answered instead.</p>}
            </div>
            <div className="self-start rounded-lg border border-line bg-raised p-5">
              <h3 className="text-[13px] text-soft">Next move to test</h3>
              <p className="mt-2 text-[17px] font-medium leading-snug">{d.nextMove.text}</p>
              <p className="mt-3 text-sm text-soft">
                <span className="num text-ink">{usd(reading.profit)}</span> to <span className="num text-ink">{usd(d.nextMove.expectedProfit)}</span> a day
                <span className={`num ml-2 ${toneText[change >= 0 ? 'good' : 'bad']}`}>{change >= 0 ? '+' : ''}{usd(change)}</span>
              </p>
              <button onClick={() => onApply(d.nextMove.levers)}
                className="mt-4 flex h-11 items-center gap-2 rounded-lg border border-rail px-4 text-sm font-medium transition-colors hover:border-ink">
                Try it <ArrowRight size={15} aria-hidden />
              </button>
            </div>
          </div>
        )}
      </div>

      <details className="group border-t border-line">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between px-5 text-sm text-soft hover:text-ink sm:px-7 [&::-webkit-details-marker]:hidden">
          <span>Move history <span className="num ml-1 text-faint">{moves.length}</span></span>
          <ChevronDown size={16} className="transition-transform group-open:rotate-180" aria-hidden />
        </summary>
        <ol className="px-5 pb-5 sm:px-7">
          {[...moves].reverse().map((m, i, list) => {
            const prev = list[i + 1], delta = prev ? m.profit - prev.profit : null
            return (
              <li key={m.at} className="relative border-l border-rail pb-1 pl-5 last:pb-0">
                <span className={`absolute -left-[5px] top-[18px] size-[9px] rounded-full border-2 border-panel ${i === 0 ? 'bg-you' : 'bg-faint'}`} />
                <button onClick={() => onApply(m.levers)} disabled={i === 0 && same(m.levers, list[0].levers)} title="Go back to this move"
                  className="num flex min-h-11 w-full flex-wrap items-center gap-x-5 gap-y-0.5 rounded-md px-2 py-2 text-left text-[13px] transition-colors enabled:hover:bg-raised">
                  <span className="text-soft">{usd(m.levers.price, 2)}<span className="mx-1.5 text-faint">/</span>{usd(m.levers.adSpend)} ads<span className="mx-1.5 text-faint">/</span>{usd(m.levers.wage, 2)} wage</span>
                  <span className="ml-auto text-ink">{usd(m.profit)} a day</span>
                  <span className={`w-16 text-right ${delta === null || delta === 0 ? 'text-faint' : toneText[delta > 0 ? 'good' : 'bad']}`}>{delta === null ? 'start' : `${delta > 0 ? '+' : ''}${usd(delta)}`}</span>
                </button>
              </li>
            )
          })}
        </ol>
      </details>
    </section>
  )
}
