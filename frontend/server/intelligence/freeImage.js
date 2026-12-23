/**
 * Free AI images for Drift sites: Cloudflare Workers AI, FLUX.1 [schnell], inside the account's
 * FREE daily allocation (10,000 neurons/day on Workers Free; over that, calls fail — nothing is
 * billed). Every image is reserved in the shared D1 ledger first (the same one the free text route
 * uses), so text + images together stay under the global cap even if billing were ever turned on.
 *
 * OFF until every gate passes (docs/intelligence/CLOUD_SETUP.md, "Images"). The prompt is built
 * here from the site's own words; the browser can't pick the model, size or steps.
 */
import { CONSENT_VERSION, json } from './freeChat.js'
import { d1Limiter, limits } from './freeCloudDeps.js'

export const IMAGE_MODEL = '@cf/black-forest-labs/flux-1-schnell'
const STEPS = 4
// Pricing page (read 2026-12-20): 4.80 neurons per 512×512 tile, 9.60 per step. Output is 1024×1024
// (4 tiles). Rounded up, never refunded once the model was called.
export const NEURONS_PER_IMAGE = Math.ceil(4 * 4.8 + STEPS * 9.6)
const MAX_PROMPT = 300
const MAX_IMAGE_BYTES = 3 * 1024 * 1024
const TIMEOUT_MS = 45_000

const STYLE = {
  // The subject goes first and fills the frame: at 4 steps FLUX follows the start of the prompt
  // most closely and blends extra objects into the main one.
  // Then plain, overcast-daylight wording and matte surfaces, to keep glare and a plastic finish out.
  photo: 'Close-up candid photograph of that single subject, which fills the frame and is shown exactly as described, soft even overcast daylight from a window, matte natural surfaces, true-to-life muted colours, ordinary imperfections, unretouched documentary photo on 35mm film',
  clay: 'Soft 3D clay-style illustration, rounded shapes, pastel colours, studio lighting, playful and friendly',
}
const SAFETY = 'Family-friendly. No text, no letters, no words, no logos, no watermarks, no brand names.'
/** Wording that makes the picture model add glare, shine or a rendered look. The site's own words
 *  still say what the picture shows; only the lighting and finish words go. */
const GLARE = /,?\s*\b(?:(?:in|with|under|by|and|of)\s+)?(?:(?:a|an|the)\s+)?(?:(?:warm|soft|bright|golden|gentle|dramatic|late|early|afternoon|morning|evening)\s+)*(?:golden[- ]hour(?: light)?|sun ?light (?:streaming|pouring|glinting)[^,.]*|(?:sunlight|light) (?:streaming|pouring|glinting)[^,.]*|sunbeams?|sun rays?|lens flares?|glow|backlight(?:ing)?|rim light(?:ing)?|studio light(?:ing)?|cinematic light(?:ing)?|reflections?|bokeh)\b/gi
const SHINE = /\b(?:glossy|shiny|shining|gleaming|glistening|glowing|sparkling|glittering|polished|lustrous|reflective|hyper-?realistic|ultra-?realistic|photorealistic|8k|4k|3d render(?:ed)?|cinematic)\s*/gi
export function naturalPrompt(text) {
  const t = text.replace(GLARE, '').replace(SHINE, '').replace(/\s+([,.])/g, '$1').replace(/([,.])(?:\s*[,.])+/g, '$1').replace(/\s{2,}/g, ' ').replace(/^[\s,.]+|[\s,.]+$/g, '')
  return t.length >= 3 ? t : text.trim()
}
/** Requests we never send to the image model. Simple on purpose; the model has its own filter too. */
const BLOCK = /\b(nude|naked|nsfw|sex|porn|gore|blood|corpse|weapon|gun|rifle|knife attack|swastika|nazi|terror|child abuse)\b/i

export function imagePolicy(env, now = new Date()) {
  const reasons = []
  if (!env || env.DRIFT_FREE_IMAGES_ENABLED !== 'true') reasons.push('images_switch_off')
  if (!env || env.DRIFT_CLOUD_FREE_PLAN_VERIFIED !== 'true') reasons.push('free_plan_not_attested')
  const expires = env && typeof env.DRIFT_CLOUD_POLICY_EXPIRES_AT === 'string' ? Date.parse(env.DRIFT_CLOUD_POLICY_EXPIRES_AT) : NaN
  if (!Number.isFinite(expires) || expires <= now.getTime()) reasons.push('policy_review_expired_or_unknown')
  const spend = env ? env.DRIFT_MAX_AI_SPEND : undefined
  if (!(spend === undefined || spend === '0')) reasons.push('spend_cap_not_zero')
  if (!env || !env.AI || typeof env.AI.run !== 'function') reasons.push('ai_binding_missing')
  if (!env || !env.DRIFT_USAGE_DB || typeof env.DRIFT_USAGE_DB.prepare !== 'function') reasons.push('usage_ledger_missing')
  return { ready: reasons.length === 0, reasons }
}

export function imageCapabilities(env, now = new Date()) {
  const p = imagePolicy(env, now)
  return { ready: p.ready, reasons: p.reasons, consentVersion: CONSENT_VERSION }
}

function isJpeg(b64) {
  try {
    const head = atob(b64.slice(0, 8))
    return head.charCodeAt(0) === 0xff && head.charCodeAt(1) === 0xd8 && head.charCodeAt(2) === 0xff
  } catch {
    return false
  }
}

/** deps: { limiter, now } (tests); production uses the D1 ledger from the env. */
export async function handleFreeImage(request, env, deps = {}) {
  const now = deps.now ?? new Date()
  const policy = imagePolicy(env, now)
  if (!policy.ready) return json(503, { ok: false, error: 'not_configured', message: 'AI pictures are off. Drift uses its built-in illustrations.' })
  if (request.method !== 'POST') return json(405, { ok: false, error: 'method_not_allowed' })
  const url = new URL(request.url)
  const origin = request.headers.get('origin')
  if (!origin || origin !== url.origin) return json(403, { ok: false, error: 'forbidden' })
  if (request.headers.get('x-drift-request') !== 'intelligence') return json(403, { ok: false, error: 'forbidden' })
  if (!(request.headers.get('content-type') || '').startsWith('application/json')) return json(422, { ok: false, error: 'invalid' })
  const raw = await request.text()
  if (raw.length > 4096) return json(413, { ok: false, error: 'too_large' })
  let body
  try {
    body = JSON.parse(raw, (k, v) => {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') throw new Error('bad key')
      return v
    })
  } catch {
    return json(422, { ok: false, error: 'invalid' })
  }
  const fields = []
  if (!body || typeof body !== 'object' || Array.isArray(body)) return json(422, { ok: false, error: 'invalid' })
  for (const k of Object.keys(body)) if (!['requestId', 'consentVersion', 'prompt', 'style', 'seed'].includes(k)) fields.push(k)
  if (typeof body.requestId !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(body.requestId)) fields.push('requestId')
  if (typeof body.prompt !== 'string' || body.prompt.trim().length < 3 || body.prompt.length > MAX_PROMPT || /[<>{}]|https?:|www\./i.test(body.prompt)) fields.push('prompt')
  if (body.style !== undefined && !Object.prototype.hasOwnProperty.call(STYLE, body.style)) fields.push('style')
  if (body.seed !== undefined && !(Number.isInteger(body.seed) && body.seed >= 0 && body.seed < 2 ** 31)) fields.push('seed')
  if (fields.length) return json(422, { ok: false, error: 'invalid', fields })
  if (body.consentVersion !== CONSENT_VERSION) return json(403, { ok: false, error: 'consent_required' })
  if (BLOCK.test(body.prompt)) return json(422, { ok: false, error: 'blocked', message: 'That picture can’t be made. Drift uses an illustration instead.' })

  const limiter = deps.limiter ?? d1Limiter(env.DRIFT_USAGE_DB, limits(env))
  const visitor = `img:${request.headers.get('cf-connecting-ip') || 'unknown'}`
  const reservation = await limiter.reserve({ userId: visitor, neurons: NEURONS_PER_IMAGE }).catch(() => ({ ok: false, reason: 'limiter_error' }))
  if (!reservation || !reservation.ok) return json(429, { ok: false, error: 'quota', reason: reservation?.reason ?? 'limit', message: 'Today’s free pictures are used up. Drift uses its built-in illustrations.' })

  const prompt = `${(body.style ?? 'photo') === 'photo' ? naturalPrompt(body.prompt) : body.prompt.trim()}. ${STYLE[body.style ?? 'photo']}. ${SAFETY}`
  let invoked = false
  let timer
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error('timeout'), { driftTimeout: true })), TIMEOUT_MS)
    })
    invoked = true
    // The model's input schema is exactly { prompt, steps } with additionalProperties: false
    // (schema-input.json, read 2026-12-21): anything else, such as a seed, makes every call fail.
    const result = await Promise.race([env.AI.run(IMAGE_MODEL, { prompt, steps: STEPS }), timeout])
    const image = result && typeof result.image === 'string' ? result.image : ''
    if (!image || image.length > MAX_IMAGE_BYTES * 1.4 || !/^[A-Za-z0-9+/=]+$/.test(image.slice(0, 2000)) || !isJpeg(image)) return json(502, { ok: false, error: 'invalid_output' })
    return json(200, { ok: true, origin: 'free_cloud_ai', model: 'flux-1-schnell', mime: 'image/jpeg', image })
  } catch (e) {
    if (e && e.driftTimeout) return json(504, { ok: false, error: 'deadline' })
    const msg = e && typeof e.message === 'string' ? e.message : ''
    if (/\b3036\b/.test(msg)) return json(429, { ok: false, error: 'quota', reason: 'provider_daily_allocation', message: 'Today’s free pictures are used up. Drift uses its built-in illustrations.' })
    // Only the error's class name and Workers AI's numeric code leave this function: never the
    // prompt, the message text or the provider payload.
    const upstreamCode = (msg.match(/\b([1-9]\d{3})\b/) || [])[1] || ''
    const upstreamName = String((e && e.name) || '').replace(/[^A-Za-z0-9_]/g, '').slice(0, 40)
    console.error(`drift image upstream error name=${upstreamName || 'unknown'} code=${upstreamCode || 'none'}`)
    return json(502, { ok: false, error: 'upstream', provider: 'workers_ai', upstreamName, upstreamCode })
  } finally {
    clearTimeout(timer)
    if (!invoked && reservation && typeof reservation.release === 'function') reservation.release()
  }
}
