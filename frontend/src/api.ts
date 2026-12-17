/** Talks to the Drift server if VITE_API_URL is set, and falls back to the built-in engine if it is not, or stops answering. */
import * as bots from './fallbackBots.ts'
import * as engine from './fallbackEngine.ts'
import type { Bot, BotId, BusinessType, ChatReply, Comparison, Inputs, Memo, Metrics, Plans, Simulation, Template } from './types.ts'

const BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, '')
const RETRY_AFTER = 15_000

export type Link = 'built-in' | 'connected' | 'lost'
let link: Link = 'built-in'
let quietUntil = 0
const listeners = new Set<() => void>()
export const onLink = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f) } }
export const getLink = () => link
function setLink(next: Link) {
  if (next !== link) { link = next; listeners.forEach(f => f()) }
}

/** Ties a browser's saved plans together. The server hashes it before storing it. */
const sessionId = (() => {
  const fresh = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
  try {
    const old = localStorage.getItem('drift-session')
    if (!old) localStorage.setItem('drift-session', fresh)
    return old ?? fresh
  } catch { return fresh }
})()

/** Rejects only when `signal` aborts. Any server trouble gives the local answer instead. */
async function ask<T>(path: string, body: unknown, local: () => T, { timeout = 5_000, signal }: { timeout?: number; signal?: AbortSignal } = {}): Promise<T> {
  if (!BASE || Date.now() < quietUntil) return local()
  try {
    const response = await fetch(BASE + path, {
      method: body ? 'POST' : 'GET', headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.any([AbortSignal.timeout(timeout), ...(signal ? [signal] : [])]),
    })
    if (!response.ok) throw new Error(`${path} answered ${response.status}`)
    const data = (await response.json()) as T
    setLink('connected')
    return data
  } catch (e) {
    if (signal?.aborted) throw e
    console.warn('Using the built-in engine:', e)
    quietUntil = Date.now() + RETRY_AFTER
    setLink('lost')
    return local()
  }
}

const label = (plan: 'A' | 'B') => (plan === 'A' ? 'Plan A - Current' : 'Plan B - What if')
const plan = (key: 'A' | 'B', business_type: BusinessType, inputs: Inputs) => ({ session_id: sessionId, business_type, plan_label: label(key), inputs })

export const getTemplates = () => ask<Template[]>('/api/templates', null, () => engine.TEMPLATES)
export const getBots = () => ask<Bot[]>('/api/bots', null, () => bots.BOTS)

export const simulate = (key: 'A' | 'B', type: BusinessType, inputs: Inputs, signal?: AbortSignal) =>
  ask<Simulation>('/api/simulate', { ...plan(key, type, inputs), save: false }, () => engine.simulate(inputs), { signal })

/** Stores a plan the owner has settled on. Does nothing without a server. */
export const savePlan = (key: 'A' | 'B', type: BusinessType, inputs: Inputs) => ask('/api/simulate', { ...plan(key, type, inputs), save: true }, () => null)

export const compare = (type: BusinessType, plans: Plans, signal?: AbortSignal) =>
  ask<Comparison>('/api/compare', { plan_a: plan('A', type, plans.A), plan_b: plan('B', type, plans.B) }, () => engine.compare(plans.A, plans.B), { signal })

export const chat = (bot_id: BotId | 'auto', message: string, business_name: string, business_type: BusinessType, current_inputs: Inputs, current_metrics: Metrics) =>
  ask<ChatReply>('/api/bots/chat', { session_id: sessionId, bot_id, message, business_name, business_type, current_inputs, current_metrics },
    () => bots.chat(bot_id, message, current_inputs), { timeout: 60_000 })

export const brief = (business_name: string, business_type: BusinessType, a: [Inputs, Metrics], b?: [Inputs, Metrics]) =>
  ask<Memo>('/api/decision-brief', {
    session_id: sessionId, business_name, business_type, plan_a_inputs: a[0], plan_a_metrics: a[1], plan_b_inputs: b?.[0] ?? null, plan_b_metrics: b?.[1] ?? null,
  }, () => bots.council(a[0], b?.[0]), { timeout: 120_000 })
