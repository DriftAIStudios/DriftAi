/**
 * Untrusted JSON intake. Caps size before JSON.parse, refuses prototype-pollution keys, bounds
 * depth, refuses control and bidi-override characters. Returns plain null-prototype-free data.
 */
import { LIMITS } from './contracts.ts'

export type ParseResult = { ok: true; value: unknown } | { ok: false; error: string }

const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor'])
// C0 controls except \n and \t; DEL; C1; bidi embedding/override/isolate; zero-width joiners used for spoofing.
const BAD_CHARS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069\u200B-\u200D\uFEFF]/

export function hasBadChars(s: string): boolean {
  return BAD_CHARS.test(s)
}

/** Accept bare JSON, JSON wrapped in a single ```json fence (small models often add one), or,
 *  when no grammar constrained the output, one JSON object with a short line of text around it. */
export function extractJsonText(raw: string): string {
  const t = raw.trim()
  const fence = /^```(?:json)?\s*\n([\s\S]*?)\n?```$/i.exec(t)
  if (fence) return fence[1].trim()
  if (t.startsWith('{')) return t
  const start = t.indexOf('{')
  const end = t.lastIndexOf('}')
  // Only a short preamble/epilogue is tolerated; anything longer is treated as not JSON.
  if (start > 0 && start <= 200 && end > start && t.length - 1 - end <= 200) return t.slice(start, end + 1)
  return t
}

export function safeParseJson(raw: string, maxBytes: number = LIMITS.maxRawOutputBytes): ParseResult {
  if (new TextEncoder().encode(raw).length > maxBytes) return { ok: false, error: `output larger than ${maxBytes} bytes` }
  const text = extractJsonText(raw)
  if (!text.startsWith('{')) return { ok: false, error: 'output is not a JSON object' }
  let value: unknown
  try {
    value = JSON.parse(text, (key, v) => {
      if (FORBIDDEN_KEYS.has(key)) throw new Error(`forbidden key ${key}`)
      return v
    })
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'invalid JSON' }
  }
  const problem = walk(value, 0)
  return problem ? { ok: false, error: problem } : { ok: true, value }
}

function walk(v: unknown, depth: number): string | null {
  if (depth > LIMITS.maxJsonDepth) return 'JSON nested too deeply'
  if (typeof v === 'string') return hasBadChars(v) ? 'control or direction-override characters are not allowed' : null
  if (Array.isArray(v)) {
    for (const x of v) {
      const p = walk(x, depth + 1)
      if (p) return p
    }
    return null
  }
  if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      if (FORBIDDEN_KEYS.has(k) || hasBadChars(k)) return `forbidden key ${JSON.stringify(k)}`
      const p = walk(x, depth + 1)
      if (p) return p
    }
  }
  return null
}

// ───────── Tiny strict-schema helpers ─────────

export type Issue = string
export type Obj = Record<string, unknown>

export function isObj(v: unknown): v is Obj {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

export function onlyKeys(o: Obj, allowed: ReadonlyArray<string>, path: string, issues: Issue[]) {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) issues.push(`${path}: unknown field "${k}"`)
}

export function str(o: Obj, key: string, path: string, max: number, issues: Issue[], opts: { optional?: boolean; min?: number } = {}): string | undefined {
  const v = o[key]
  if (v === undefined) {
    if (!opts.optional) issues.push(`${path}.${key}: required`)
    return undefined
  }
  if (typeof v !== 'string') {
    issues.push(`${path}.${key}: must be text`)
    return undefined
  }
  const t = v.trim()
  if (t.length < (opts.min ?? 1)) issues.push(`${path}.${key}: must not be empty`)
  if (t.length > max) issues.push(`${path}.${key}: longer than ${max} characters`)
  return t
}

export function oneOf<T extends string>(o: Obj, key: string, values: ReadonlyArray<T>, path: string, issues: Issue[], optional = false): T | undefined {
  const v = o[key]
  if (v === undefined && optional) return undefined
  if (typeof v !== 'string' || !(values as ReadonlyArray<string>).includes(v)) {
    issues.push(`${path}.${key}: must be one of ${values.join(', ')}`)
    return undefined
  }
  return v as T
}
