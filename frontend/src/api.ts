/**
 * Talks to the Drift server (same-origin `/api/*` Cloudflare Pages proxy by default when
 * `VITE_API_URL` is empty or unset) and falls back cleanly to the built-in engine if offline
 * or when `VITE_OFFLINE_MODE === "true"`.
 */
import * as bots from './fallbackBots.ts'
import * as engine from './fallbackEngine.ts'
import type {
  Bot,
  BotId,
  BusinessType,
  CalendarEvent,
  CalendarEventInput,
  ChatReply,
  Comparison,
  Inputs,
  Memo,
  Metrics,
  Plans,
  Simulation,
  Template,
} from './types.ts'

const RAW_BASE = import.meta.env.VITE_API_URL as string | undefined
const BASE = RAW_BASE ? RAW_BASE.replace(/\/+$/, '') : ''
const FORCE_OFFLINE = import.meta.env.VITE_OFFLINE_MODE === 'true'
const RETRY_AFTER = 15_000
const CALENDAR_STORAGE_KEY = 'drift-calendar-events'

export type Link = 'live' | 'offline' | 'reconnecting'
let link: Link = FORCE_OFFLINE ? 'offline' : 'reconnecting'
let quietUntil = 0
const listeners = new Set<() => void>()
export const onLink = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f) } }
export const getLink = () => link
function setLink(next: Link) {
  if (next !== link) { link = next; listeners.forEach(f => f()) }
}

/** Ties a browser's saved plans together. Scoped by signed-in user.sub when present; server hashes it. */
const anonSessionId = (() => {
  const fresh = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
  try {
    const old = localStorage.getItem('drift-session')
    if (!old) localStorage.setItem('drift-session', fresh)
    return old ?? fresh
  } catch { return fresh }
})()

export function getSessionId(): string {
  try {
    const raw = localStorage.getItem('drift-auth-user')
    if (raw) {
      const user = JSON.parse(raw) as { sub?: string; provider?: string } | null
      if (user && typeof user.sub === 'string' && user.sub.trim() && user.provider !== 'guest') {
        return `user:${user.sub.trim()}`.slice(0, 200)
      }
    }
  } catch { /* fallback to anonymous session */ }
  return anonSessionId
}

/** Rejects only when `signal` aborts. Any server trouble falls back to the local engine. */
async function ask<T>(
  path: string,
  body: unknown,
  local: () => T,
  { timeout = 6_000, signal, method }: { timeout?: number; signal?: AbortSignal; method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' } = {},
): Promise<T> {
  if (FORCE_OFFLINE) {
    setLink('offline')
    return local()
  }
  if (Date.now() < quietUntil) {
    return local()
  }
  const httpMethod = method ?? (body !== null && body !== undefined ? 'POST' : 'GET')
  try {
    if (link === 'offline') setLink('reconnecting')
    const response = await fetch(BASE + path, {
      method: httpMethod,
      headers: body !== null && body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: body !== null && body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.any([AbortSignal.timeout(timeout), ...(signal ? [signal] : [])]),
    })
    if (!response.ok) throw new Error(`${path} answered ${response.status}`)
    if (response.status === 204) {
      setLink('live')
      return local()
    }
    const contentType = response.headers.get('content-type') || ''
    if (!contentType.includes('application/json')) {
      throw new Error(`${path} returned non-JSON content`)
    }
    const data = (await response.json()) as T
    quietUntil = 0
    setLink('live')
    return data
  } catch (e) {
    if (signal?.aborted) throw e
    console.warn('Using local fallback engine:', e)
    if (!path.startsWith('/api/calendar')) {
      quietUntil = Date.now() + RETRY_AFTER
      setLink('offline')
    }
    return local()
  }
}

const label = (plan: 'A' | 'B') => (plan === 'A' ? 'Plan A - Current' : 'Plan B - What if')
const plan = (key: 'A' | 'B', business_type: BusinessType, inputs: Inputs) => ({ session_id: getSessionId(), business_type, plan_label: label(key), inputs })

export const getTemplates = () => ask<Template[]>('/api/templates', null, () => engine.TEMPLATES)
export const getBots = () => ask<Bot[]>('/api/bots', null, () => bots.BOTS)

export const simulate = (key: 'A' | 'B', type: BusinessType, inputs: Inputs, signal?: AbortSignal) =>
  ask<Simulation>('/api/simulate', { ...plan(key, type, inputs), save: false }, () => engine.simulate(inputs), { signal })

/** Stores a plan the owner has settled on. Does nothing when offline. */
export const savePlan = (key: 'A' | 'B', type: BusinessType, inputs: Inputs) => ask('/api/simulate', { ...plan(key, type, inputs), save: true }, () => null)

export const compare = (type: BusinessType, plans: Plans, signal?: AbortSignal) =>
  ask<Comparison>('/api/compare', { plan_a: plan('A', type, plans.A), plan_b: plan('B', type, plans.B) }, () => engine.compare(plans.A, plans.B), { signal })

export const chat = (bot_id: BotId | 'auto', message: string, business_name: string, business_type: BusinessType, current_inputs: Inputs, current_metrics: Metrics) =>
  ask<ChatReply>('/api/bots/chat', { session_id: getSessionId(), bot_id, message, business_name, business_type, current_inputs, current_metrics },
    () => bots.chat(bot_id, message, current_inputs), { timeout: 60_000 })

export const brief = (business_name: string, business_type: BusinessType, a: [Inputs, Metrics], b?: [Inputs, Metrics]) =>
  ask<Memo>('/api/decision-brief', {
    session_id: getSessionId(), business_name, business_type, plan_a_inputs: a[0], plan_a_metrics: a[1], plan_b_inputs: b?.[0] ?? null, plan_b_metrics: b?.[1] ?? null,
  }, () => bots.council(a[0], b?.[0]), { timeout: 120_000 })

// ───────── Calendar API (optimistic localStorage cache synced with FastAPI /api/calendar) ─────────

export function readLocalCalendar(): CalendarEvent[] {
  try {
    const raw = JSON.parse(localStorage.getItem(CALENDAR_STORAGE_KEY) ?? 'null')
    if (!Array.isArray(raw)) return []
    return raw.filter((e): e is CalendarEvent => !!e && typeof e.id === 'string' && typeof e.date === 'string' && typeof e.title === 'string' && typeof e.amount === 'number')
  } catch {
    return []
  }
}

export function writeLocalCalendar(events: CalendarEvent[]): void {
  try {
    localStorage.setItem(CALENDAR_STORAGE_KEY, JSON.stringify(events))
  } catch { /* private browsing */ }
}

export const listCalendarEvents = () =>
  ask<CalendarEvent[]>(`/api/calendar?session_id=${encodeURIComponent(getSessionId())}`, null, readLocalCalendar, { method: 'GET' })

export const createCalendarEvent = (input: CalendarEventInput, localEvent: CalendarEvent) =>
  ask<CalendarEvent>('/api/calendar', { session_id: getSessionId(), ...input }, () => localEvent, { method: 'POST' })

export const updateCalendarEvent = (id: string, input: CalendarEventInput, localEvent: CalendarEvent) =>
  ask<CalendarEvent>(`/api/calendar/${encodeURIComponent(id)}`, { session_id: getSessionId(), ...input }, () => localEvent, { method: 'PATCH' })

export const deleteCalendarEvent = (id: string) =>
  ask<{ ok: boolean }>(`/api/calendar/${encodeURIComponent(id)}`, null, () => ({ ok: true }), { method: 'DELETE' })
