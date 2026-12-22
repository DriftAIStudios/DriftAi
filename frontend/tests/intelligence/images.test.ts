/**
 * Free AI pictures: server route gates and limits; renderer embeds only its own picture tags.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { handleFreeImage, imageCapabilities, NEURONS_PER_IMAGE } from '../../server/intelligence/freeImage.js'
import { imageSlots, renderSite, staticArtifactIssues } from '../../src/intelligence/site/renderer.ts'
import { normalizeTurnShape, parseBuilderTurn } from '../../src/intelligence/site/document.ts'

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]).toString('base64')
const env = (extra: Record<string, unknown> = {}) => ({ DRIFT_FREE_IMAGES_ENABLED: 'true', DRIFT_CLOUD_FREE_PLAN_VERIFIED: 'true', DRIFT_CLOUD_POLICY_EXPIRES_AT: '2099-01-01T00:00:00Z', AI: { run: async () => ({ image: JPEG }) }, DRIFT_USAGE_DB: { prepare() {} }, ...extra })
const body = (x: Record<string, unknown> = {}) => ({ requestId: 'img_12345678', consentVersion: 'drift-cloud-consent-1', prompt: 'a scruffy dog asleep on a cream sofa', style: 'photo', seed: 7, ...x })
const req = (b: unknown = body(), h: Record<string, string> = {}) => new Request('https://driftai.pages.dev/api/intelligence/image', { method: 'POST', headers: { origin: 'https://driftai.pages.dev', 'x-drift-request': 'intelligence', 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.5', ...h }, body: JSON.stringify(b) })
const okLimiter = () => { const calls: number[] = []; return { calls, reserve: async ({ neurons }: { neurons: number }) => (calls.push(neurons), { ok: true, release() {} }) } }

test('off unless every gate passes', async () => {
  for (const drop of ['DRIFT_FREE_IMAGES_ENABLED', 'DRIFT_CLOUD_FREE_PLAN_VERIFIED', 'DRIFT_CLOUD_POLICY_EXPIRES_AT', 'AI', 'DRIFT_USAGE_DB']) {
    const e: Record<string, unknown> = env(); delete e[drop]
    assert.equal((await handleFreeImage(req(), e, { limiter: okLimiter() })).status, 503, drop)
    assert.equal(imageCapabilities(e).ready, false)
  }
  assert.equal((await handleFreeImage(req(), env({ DRIFT_MAX_AI_SPEND: '5' }), { limiter: okLimiter() })).status, 503)
  assert.equal(imageCapabilities(env()).ready, true)
})

test('reserves the pessimistic cost first; returns a JPEG; fixed model and steps', async () => {
  const lim = okLimiter()
  let input: any
  const e = env({ AI: { run: async (model: string, i: unknown) => ((input = { model, i }), { image: JPEG }) } })
  const res = await handleFreeImage(req(), e, { limiter: lim })
  assert.equal(res.status, 200)
  assert.equal((await res.json()).image, JPEG)
  assert.deepEqual(lim.calls, [NEURONS_PER_IMAGE])
  assert.equal(input.model, '@cf/black-forest-labs/flux-1-schnell')
  assert.equal(input.i.steps, 4)
  // Workers AI rejects any key beyond prompt and steps (additionalProperties: false).
  assert.deepEqual(Object.keys(input.i).sort(), ['prompt', 'steps'])
  assert.ok(/no text/i.test(input.i.prompt) && input.i.prompt.startsWith('a scruffy dog'))
})

test('gates: origin, header, consent, bad prompt, blocked words, extra fields — no model call', async () => {
  for (const [r, status] of [
    [req(body(), { origin: 'https://evil.example' }), 403], [req(body(), { 'x-drift-request': 'x' }), 403], [req(body({ consentVersion: 'old' })), 403],
    [req(body({ prompt: 'see https://x.example' })), 422], [req(body({ prompt: '<b>dog</b>' })), 422], [req(body({ prompt: 'a nude figure' })), 422],
    [req(body({ steps: 8 })), 422], [req(body({ style: 'anime' })), 422],
  ] as Array<[Request, number]>) {
    let called = false
    const res = await handleFreeImage(r, env({ AI: { run: async () => ((called = true), { image: JPEG }) } }), { limiter: okLimiter() })
    assert.equal(res.status, status)
    assert.equal(called, false)
  }
})

test('daily limit → 429 with no model call; provider allocation (3036) → 429; non-JPEG rejected', async () => {
  let called = false
  const full = { reserve: async () => ({ ok: false, reason: 'daily_limit' }) }
  assert.equal((await handleFreeImage(req(), env({ AI: { run: async () => ((called = true), {}) } }), { limiter: full })).status, 429)
  assert.equal(called, false)
  assert.equal((await handleFreeImage(req(), env({ AI: { run: async () => { throw new Error('3036: daily free allocation') } } }), { limiter: okLimiter() })).status, 429)
  assert.equal((await handleFreeImage(req(), env({ AI: { run: async () => ({ image: Buffer.from('<svg>').toString('base64') }) } }), { limiter: okLimiter() })).status, 502)
})

const siteDoc = () => {
  const t: any = { kind: 'create', assumptions: [], document: { schemaVersion: 1, name: 'Biscuit House', purpose: 'Pet sitting', theme: { palette: 'warm', display: 'serif', density: 'airy', corners: 'soft' },
    page: { id: 'home', title: 'Biscuit House', description: 'Pet sitting.', sections: [
      { id: 'top', kind: 'hero', layout: 'split', heading: 'Pet sitting with familiar faces.', photo: 'a scruffy dog asleep on a cream sofa' },
      { id: 'ways', kind: 'services', layout: 'cards', heading: 'Ways we help', items: [{ title: 'Sleepovers', body: 'On our sofa.', photo: 'a dog curled up on a sofa' }, { title: 'House visits', body: 'Food and play.' }] },
      { id: 'hello', kind: 'contact', layout: 'centered', heading: 'Say hello', body: 'Tell us your dates.' } ] } } }
  normalizeTurnShape(t)
  const r = parseBuilderTurn(t)
  assert.equal(r.ok, true, JSON.stringify(!r.ok && r.issues))
  return (r as any).turn.document
}

test('slots come from the site; pictures replace illustrations; only our picture tags pass the scan', () => {
  const d = siteDoc()
  const slots = imageSlots(d)
  assert.deepEqual(slots.map(s => s.key), ['top', 'ways/0', 'ways/1'])
  assert.equal(slots[0].prompt, 'a scruffy dog asleep on a cream sofa, for pet sitting')
  // A card's picture leads with the card's name (lower case, no caption-like colon) so it shows
  // that product, and says what kind of business it is for.
  assert.equal(slots[1].prompt, 'sleepovers, a dog curled up on a sofa, for pet sitting')
  assert.equal(slots[1].alt, 'a dog curled up on a sofa')
  const pic = `data:image/webp;base64,${Buffer.from('RIFFxxxxWEBP').toString('base64')}`
  const html = renderSite(d, new Map([['top', pic], ['ways/0', pic], ['ways/1', pic]]))
  assert.equal((html.match(/<img class="photo"/g) ?? []).length, 3)
  assert.deepEqual(staticArtifactIssues(html), [])
  assert.ok(html.includes('alt="a scruffy dog asleep on a cream sofa"'))
  // Anything that isn't a clean inline webp/jpeg is ignored (illustration stays).
  const bad = renderSite(d, new Map([['top', 'https://evil.example/x.jpg'], ['ways/0', 'data:image/svg+xml;base64,PHN2Zz4=']]))
  assert.equal(bad.includes('<img'), false)
  for (const evil of ['<img src="https://x.example/a.jpg">', '<img class="photo" src="data:image/svg+xml;base64,AAAA" alt="" loading="lazy" decoding="async">']) {
    assert.ok(staticArtifactIssues(html.replace('</main>', `${evil}</main>`)).length > 0, evil)
  }
})

test('model errors report only a safe name and numeric code', async () => {
  const boom = Object.assign(new Error('AiError: 5006: Error: required properties at \'/\' are \'prompt\'; secret prompt text'), { name: 'InferenceUpstreamError' })
  const e = env({ AI: { run: async () => { throw boom } } })
  const orig = console.error; const logged: string[] = []; console.error = (m: string) => logged.push(m)
  try {
    const res = await handleFreeImage(req(), e, { limiter: okLimiter() })
    assert.equal(res.status, 502)
    const j = await res.json()
    assert.deepEqual(j, { ok: false, error: 'upstream', provider: 'workers_ai', upstreamName: 'InferenceUpstreamError', upstreamCode: '5006' })
    assert.ok(!JSON.stringify(j).includes('secret') && !logged.join().includes('secret'))
  } finally { console.error = orig }
})

test('card names lead picture prompts unless the description already starts with them', () => {
  const d = siteDoc()
  d.page.sections[1].items[0].photo = 'Sleepover with a beagle on a blanket'
  assert.equal(imageSlots(d)[1].prompt, 'Sleepover with a beagle on a blanket, for pet sitting')
})

test('the builder asks for one exact subject per picture, described by its look', async () => {
  const { SITE_SYSTEM_PROMPT } = await import('../../src/intelligence/site/prompt.ts')
  assert.match(SITE_SYSTEM_PROMPT, /show ONE thing, the exact product or service the card names/)
  assert.match(SITE_SYSTEM_PROMPT, /what it\s+looks like/)
})

test('the picture reply names only what changed after an edit', async () => {
  const { picturesReply } = await import('../../src/intelligence/images.ts')
  const d = siteDoc()
  const all = new Map([['top', 'a'], ['ways/0', 'b'], ['ways/1', 'c']])
  assert.match(picturesReply(d, new Set(), all, null), /^Added 3 AI pictures, made from the site’s own words\. Undo/)
  assert.equal(picturesReply(d, new Set(['top', 'ways/1']), all, null), 'Made a new picture for “Sleepovers”; the others stay the same. Undo goes back to the illustrations.')
  assert.match(picturesReply(d, new Set(['ways/1']), all, null), /for “Pet sitting with familiar faces\.” and “Sleepovers”;/)
})

test('the business name never reaches a picture prompt, so no fake signs get painted', () => {
  const d = siteDoc()
  d.page.sections[0].photo = 'A steaming bowl at Biscuit House, warm light'
  d.page.sections[1].items[1].body = 'Biscuit house visits with food and play.'
  const slots = imageSlots(d)
  for (const s of slots) assert.doesNotMatch(s.prompt, /biscuit house/i, s.prompt)
  assert.equal(slots[0].prompt, 'A steaming bowl at, warm light, for pet sitting')
  assert.match(slots[2].prompt, /^house visits, visits with food and play\. For Pet sitting$/)
})
