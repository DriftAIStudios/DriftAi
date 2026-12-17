import type { ReactNode } from 'react'

export type Tone = 'good' | 'warn' | 'bad'
export const gapTone = (gap: number): Tone => (gap > -5 ? 'good' : gap > -60 ? 'warn' : 'bad')

const TONES: Record<Tone, string> = { good: 'bg-good-bg text-good', warn: 'bg-warn-bg text-warn', bad: 'bg-bad-bg text-bad' }
export const toneText: Record<Tone, string> = { good: 'text-good', warn: 'text-warn', bad: 'text-bad' }

export const Pill = ({ tone, children }: { tone: Tone; children: ReactNode }) => (
  <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium transition-colors ${TONES[tone]}`}>{children}</span>
)
