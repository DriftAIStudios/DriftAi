/**
 * Canonical site document and builder turns. The model proposes these as untrusted JSON; nothing
 * here is HTML. Validation is strict (unknown fields rejected) and section-specific: each section
 * kind allows only its own layouts and fields.
 */
import { LIMITS } from '../contracts.ts'
import { EMAIL_RE, PHONE_RE, PRICE_RE, type Constraint } from '../context.ts'
import { isObj, oneOf, onlyKeys, str, type Issue, type Obj } from '../json.ts'

export const PALETTES = ['paper', 'midnight', 'ocean', 'warm', 'forest', 'rose', 'ink', 'ember'] as const
export const DISPLAYS = ['sans', 'serif'] as const
export const DENSITIES = ['airy', 'compact'] as const
export const CORNERS = ['soft', 'square'] as const
export const SECTION_KINDS = ['hero', 'text', 'services', 'faq', 'gallery', 'cta', 'contact'] as const
export const ARTWORK = ['none', 'abstract', 'geometry'] as const

export type Palette = (typeof PALETTES)[number]
export type SectionKind = (typeof SECTION_KINDS)[number]
export type Artwork = (typeof ARTWORK)[number]

export interface Theme { palette: Palette; display: (typeof DISPLAYS)[number]; density: (typeof DENSITIES)[number]; corners: (typeof CORNERS)[number] }
export interface Item { title: string; body: string }
export interface Link { label: string; targetId: string }

export interface Section {
  id: string
  kind: SectionKind
  heading: string
  body?: string
  layout: string
  items?: Item[]
  link?: Link
  artwork?: Artwork
}

export interface SiteDocument {
  schemaVersion: 1
  name: string
  purpose: string
  theme: Theme
  page: { id: string; title: string; description: string; sections: Section[] }
}

export type Edit =
  | { op: 'replaceText'; targetId: string; field: 'heading' | 'body'; value: string }
  | { op: 'setTheme'; theme: Theme }
  | { op: 'insertSection'; afterId: string | null; section: Section }
  | { op: 'moveSection'; targetId: string; afterId: string | null }
  | { op: 'removeSection'; targetId: string }

export type BuilderTurn =
  | { kind: 'create'; document: SiteDocument; assumptions: string[] }
  | { kind: 'edit'; operations: Edit[]; assumptions: string[] }
  | { kind: 'answer'; reply: string; evidenceNodeIds: string[] }
  | { kind: 'clarify'; question: string }
  | { kind: 'unsupported'; reason: string }

/** Per-kind rules. `items`: [min,max] or null (not allowed). */
export const KIND_RULES: Record<SectionKind, { layouts: string[]; body: 'required' | 'optional' | 'none'; items: [number, number] | null; link: 'required' | 'optional' | 'none'; artwork: Artwork[] | null }> = {
  hero: { layouts: ['split', 'centered'], body: 'optional', items: null, link: 'optional', artwork: ['none', 'abstract', 'geometry'] },
  text: { layouts: ['editorial', 'centered'], body: 'required', items: null, link: 'optional', artwork: null },
  services: { layouts: ['cards', 'rows'], body: 'optional', items: [1, LIMITS.maxItems], link: 'optional', artwork: null },
  faq: { layouts: ['rows'], body: 'optional', items: [1, LIMITS.maxFaqItems], link: 'none', artwork: null },
  gallery: { layouts: ['cards', 'editorial'], body: 'optional', items: [0, LIMITS.maxItems], link: 'none', artwork: ['abstract', 'geometry'] },
  cta: { layouts: ['centered', 'split'], body: 'optional', items: null, link: 'required', artwork: null },
  contact: { layouts: ['centered', 'editorial'], body: 'required', items: null, link: 'none', artwork: null },
}

export const LAYOUTS_BY_KIND: Record<SectionKind, string[]> = Object.fromEntries(SECTION_KINDS.map(k => [k, KIND_RULES[k].layouts])) as Record<SectionKind, string[]>

const ID_RE = /^[a-z][a-z0-9-]{0,31}$/
/** Anything that looks like markup, a URL, a script scheme or CSS escape hatch. */
const UNSAFE_TEXT = /<\s*[a-z!/?]|(?:https?|ftp|javascript|data|vbscript|file|mailto|tel):|www\.|\burl\s*\(|@import|\bexpression\s*\(|&#|\{\{/i

function checkText(value: string | undefined, path: string, issues: Issue[]) {
  if (value !== undefined && UNSAFE_TEXT.test(value)) issues.push(`${path}: markup, links or URLs are not allowed in text`)
}

function parseTheme(v: unknown, path: string, issues: Issue[]): Theme | undefined {
  if (!isObj(v)) {
    issues.push(`${path}: required object`)
    return undefined
  }
  onlyKeys(v, ['palette', 'display', 'density', 'corners'], path, issues)
  const palette = oneOf(v, 'palette', PALETTES, path, issues)
  const display = oneOf(v, 'display', DISPLAYS, path, issues)
  const density = oneOf(v, 'density', DENSITIES, path, issues)
  const corners = oneOf(v, 'corners', CORNERS, path, issues)
  return palette && display && density && corners ? { palette, display, density, corners } : undefined
}

function parseId(o: Obj, key: string, path: string, issues: Issue[]): string | undefined {
  const v = o[key]
  if (typeof v !== 'string' || !ID_RE.test(v)) {
    issues.push(`${path}.${key}: must be a short id (a-z, 0-9, -; starts with a letter; max ${LIMITS.maxIdLength})`)
    return undefined
  }
  return v
}

export function parseSection(v: unknown, path: string, issues: Issue[]): Section | undefined {
  if (!isObj(v)) {
    issues.push(`${path}: must be an object`)
    return undefined
  }
  onlyKeys(v, ['id', 'kind', 'heading', 'body', 'layout', 'items', 'link', 'artwork'], path, issues)
  const id = parseId(v, 'id', path, issues)
  const kind = oneOf(v, 'kind', SECTION_KINDS, path, issues)
  const heading = str(v, 'heading', path, LIMITS.maxHeading, issues)
  checkText(heading, `${path}.heading`, issues)
  if (!kind) return undefined
  const rule = KIND_RULES[kind]
  const layout = oneOf(v, 'layout', rule.layouts, path, issues)
  const section: Section = { id: id ?? '', kind, heading: heading ?? '', layout: layout ?? '' }

  if (rule.body === 'none' && v.body !== undefined) issues.push(`${path}.body: not allowed for ${kind}`)
  else if (v.body !== undefined || rule.body === 'required') {
    const body = str(v, 'body', path, LIMITS.maxBody, issues, { optional: rule.body !== 'required' })
    checkText(body, `${path}.body`, issues)
    if (body !== undefined) section.body = body
  }

  if (rule.items === null) {
    if (v.items !== undefined) issues.push(`${path}.items: not allowed for ${kind}`)
  } else if (v.items !== undefined || rule.items[0] > 0) {
    const raw = v.items
    if (!Array.isArray(raw)) issues.push(`${path}.items: required list for ${kind}`)
    else {
      const [min, max] = rule.items
      if (raw.length < min || raw.length > max) issues.push(`${path}.items: needs ${min}–${max} entries`)
      section.items = []
      raw.slice(0, max).forEach((it, n) => {
        const p = `${path}.items[${n}]`
        if (!isObj(it)) {
          issues.push(`${p}: must be an object`)
          return
        }
        onlyKeys(it, ['title', 'body'], p, issues)
        const title = str(it, 'title', p, LIMITS.maxItemTitle, issues)
        const body = str(it, 'body', p, LIMITS.maxItemBody, issues)
        checkText(title, `${p}.title`, issues)
        checkText(body, `${p}.body`, issues)
        section.items!.push({ title: title ?? '', body: body ?? '' })
      })
    }
  }

  if (rule.link === 'none') {
    if (v.link !== undefined) issues.push(`${path}.link: not allowed for ${kind}`)
  } else if (v.link !== undefined || rule.link === 'required') {
    if (!isObj(v.link)) issues.push(`${path}.link: required object for ${kind}`)
    else {
      onlyKeys(v.link, ['label', 'targetId'], `${path}.link`, issues)
      const label = str(v.link, 'label', `${path}.link`, LIMITS.maxLinkLabel, issues)
      checkText(label, `${path}.link.label`, issues)
      const targetId = parseId(v.link, 'targetId', `${path}.link`, issues)
      if (label && targetId) section.link = { label, targetId }
    }
  }

  if (rule.artwork === null) {
    if (v.artwork !== undefined) issues.push(`${path}.artwork: not allowed for ${kind}`)
  } else if (v.artwork !== undefined || kind === 'gallery') {
    const art = oneOf(v, 'artwork', rule.artwork, path, issues)
    if (art) section.artwork = art
  }
  return section
}

export function parseDocument(v: unknown, issues: Issue[], path = 'document'): SiteDocument | undefined {
  if (!isObj(v)) {
    issues.push(`${path}: must be an object`)
    return undefined
  }
  onlyKeys(v, ['schemaVersion', 'name', 'purpose', 'theme', 'page'], path, issues)
  if (v.schemaVersion !== 1) issues.push(`${path}.schemaVersion: must be 1`)
  const name = str(v, 'name', path, LIMITS.maxName, issues)
  const purpose = str(v, 'purpose', path, LIMITS.maxPurpose, issues)
  checkText(name, `${path}.name`, issues)
  checkText(purpose, `${path}.purpose`, issues)
  const theme = parseTheme(v.theme, `${path}.theme`, issues)
  if (!isObj(v.page)) {
    issues.push(`${path}.page: required object`)
    return undefined
  }
  const page = v.page
  onlyKeys(page, ['id', 'title', 'description', 'sections'], `${path}.page`, issues)
  const pageId = parseId(page, 'id', `${path}.page`, issues)
  const title = str(page, 'title', `${path}.page`, LIMITS.maxTitle, issues)
  const description = str(page, 'description', `${path}.page`, LIMITS.maxDescription, issues)
  checkText(title, `${path}.page.title`, issues)
  checkText(description, `${path}.page.description`, issues)
  if (!Array.isArray(page.sections)) {
    issues.push(`${path}.page.sections: required list`)
    return undefined
  }
  const sections: Section[] = []
  page.sections.slice(0, LIMITS.maxSections + 1).forEach((s, n) => {
    const parsed = parseSection(s, `${path}.page.sections[${n}]`, issues)
    if (parsed) sections.push(parsed)
  })
  if (!name || !purpose || !theme || !pageId || !title || !description) return undefined
  return { schemaVersion: 1, name, purpose, theme, page: { id: pageId, title, description, sections } }
}

/** Whole-document semantic rules, applied after every create and every edit. */
export function semanticIssues(doc: SiteDocument): Issue[] {
  const issues: Issue[] = []
  const s = doc.page.sections
  if (s.length < LIMITS.minSections || s.length > LIMITS.maxSections) issues.push(`page needs ${LIMITS.minSections}–${LIMITS.maxSections} sections`)
  if (s[0]?.kind !== 'hero') issues.push('the first section must be the hero')
  if (s.filter(x => x.kind === 'hero').length > 1) issues.push('only one hero section is allowed')
  const ids = new Set<string>()
  for (const x of s) {
    if (ids.has(x.id) || x.id === doc.page.id) issues.push(`duplicate id "${x.id}"`)
    ids.add(x.id)
  }
  for (const x of s) {
    if (x.link && !ids.has(x.link.targetId)) issues.push(`section "${x.id}" links to missing section "${x.link.targetId}"`)
    if (x.link && x.link.targetId === x.id) issues.push(`section "${x.id}" links to itself`)
  }
  const total = allText(doc).reduce((n, t) => n + t.length, 0)
  if (total > LIMITS.maxAggregateText) issues.push('the page has too much text in total')
  return issues
}

export function allText(doc: SiteDocument): string[] {
  const out = [doc.name, doc.purpose, doc.page.title, doc.page.description]
  for (const x of doc.page.sections) {
    out.push(x.heading)
    if (x.body) out.push(x.body)
    if (x.link) out.push(x.link.label)
    for (const it of x.items ?? []) out.push(it.title, it.body)
  }
  return out
}

/**
 * Deterministic checks for forbidden or invented data. `supplied` is the user's own text: a phone
 * number or email the user typed may appear; anything else that looks like one is invented.
 */
export function dataIssues(doc: SiteDocument, constraints: ReadonlyArray<Constraint>, supplied: string): Issue[] {
  const issues: Issue[] = []
  const text = allText(doc).join('\n')
  const active = new Set(constraints.filter(c => c.active).map(c => c.kind))
  const suppliedDigits = supplied.replace(/[^\d.]/g, ' ')
  for (const p of text.match(new RegExp(PRICE_RE.source, 'gi')) ?? []) {
    if (active.has('forbid_prices')) issues.push('the page shows a price, but the user said no prices')
    else {
      const amount = (p.match(/\d+(?:[.,]\d+)?/) ?? [''])[0].replace(',', '.')
      if (!amount || !suppliedDigits.split(/\s+/).some(d => d === amount || d === amount.replace(/\.0+$/, ''))) issues.push(`the page shows a price the user never supplied ("${p.trim()}")`)
    }
  }
  const phones = text.match(new RegExp(PHONE_RE, 'g')) ?? []
  for (const p of phones) {
    if (active.has('forbid_phone')) issues.push('the page shows a phone number, but the user said no phone numbers')
    else if (!supplied.replace(/\D/g, '').includes(p.replace(/\D/g, ''))) issues.push(`invented phone number "${p}"`)
  }
  const emails = text.match(new RegExp(EMAIL_RE, 'gi')) ?? []
  for (const m of emails) {
    if (active.has('forbid_email')) issues.push('the page shows an email address, but the user said no email')
    else if (!supplied.toLowerCase().includes(m.toLowerCase())) issues.push(`invented email address "${m}"`)
  }
  return [...new Set(issues)]
}

function parseAssumptions(o: Obj, issues: Issue[]): string[] {
  const v = o.assumptions
  if (v === undefined) return []
  if (!Array.isArray(v) || v.length > LIMITS.maxAssumptions) {
    issues.push(`assumptions: list of up to ${LIMITS.maxAssumptions}`)
    return []
  }
  return v.map((a, n) => {
    if (typeof a !== 'string' || !a.trim() || a.length > LIMITS.maxAssumptionLength) issues.push(`assumptions[${n}]: short text`)
    else checkText(a, `assumptions[${n}]`, issues)
    return typeof a === 'string' ? a.trim() : ''
  })
}

function parseEdit(v: unknown, path: string, issues: Issue[]): Edit | undefined {
  if (!isObj(v)) {
    issues.push(`${path}: must be an object`)
    return undefined
  }
  switch (v.op) {
    case 'replaceText': {
      onlyKeys(v, ['op', 'targetId', 'field', 'value'], path, issues)
      const targetId = parseId(v, 'targetId', path, issues)
      const field = oneOf(v, 'field', ['heading', 'body'] as const, path, issues)
      const value = str(v, 'value', path, field === 'heading' ? LIMITS.maxHeading : LIMITS.maxBody, issues)
      checkText(value, `${path}.value`, issues)
      return targetId && field && value !== undefined ? { op: 'replaceText', targetId, field, value } : undefined
    }
    case 'setTheme': {
      onlyKeys(v, ['op', 'theme'], path, issues)
      const theme = parseTheme(v.theme, `${path}.theme`, issues)
      return theme ? { op: 'setTheme', theme } : undefined
    }
    case 'insertSection': {
      onlyKeys(v, ['op', 'afterId', 'section'], path, issues)
      const afterId = v.afterId === null ? null : parseId(v, 'afterId', path, issues)
      const section = parseSection(v.section, `${path}.section`, issues)
      return section && afterId !== undefined ? { op: 'insertSection', afterId, section } : undefined
    }
    case 'moveSection': {
      onlyKeys(v, ['op', 'targetId', 'afterId'], path, issues)
      const targetId = parseId(v, 'targetId', path, issues)
      const afterId = v.afterId === null ? null : parseId(v, 'afterId', path, issues)
      return targetId && afterId !== undefined ? { op: 'moveSection', targetId, afterId } : undefined
    }
    case 'removeSection': {
      onlyKeys(v, ['op', 'targetId'], path, issues)
      const targetId = parseId(v, 'targetId', path, issues)
      return targetId ? { op: 'removeSection', targetId } : undefined
    }
    default:
      issues.push(`${path}.op: unknown operation`)
      return undefined
  }
}

export type TurnResult = { ok: true; turn: BuilderTurn } | { ok: false; issues: Issue[] }

/**
 * Structural tidy-up of a model's raw turn BEFORE strict validation. It never invents content:
 * it only removes fields a section kind doesn't allow, drops sections missing content they
 * require (when enough sections remain), fills a missing or broken button target with an existing
 * section, and moves the hero to the top. Everything left still goes through every strict check.
 * Returns the notes of what it changed (shown to the user as assumptions).
 */
export function normalizeTurnShape(v: unknown): string[] {
  const notes: string[] = []
  if (!isObj(v)) return notes
  const fixSection = (sec: Record<string, unknown>): 'keep' | 'drop' => {
    const kind = sec.kind as SectionKind
    const rule = KIND_RULES[kind]
    if (!rule) return 'keep'
    if (rule.body === 'none' && 'body' in sec) delete sec.body
    if (rule.items === null && 'items' in sec) delete sec.items
    if (rule.link === 'none' && 'link' in sec) delete sec.link
    if (rule.artwork === null && 'artwork' in sec) delete sec.artwork
    if (typeof sec.layout !== 'string' || !rule.layouts.includes(sec.layout)) sec.layout = rule.layouts[0]
    if (rule.items && rule.items[0] > 0 && (!Array.isArray(sec.items) || sec.items.length === 0)) return 'drop'
    if (rule.body === 'required' && (typeof sec.body !== 'string' || !sec.body.trim())) return 'drop'
    return 'keep'
  }
  const page = isObj(v.document) && isObj(v.document.page) ? v.document.page : null
  if (v.kind === 'create' && page && Array.isArray(page.sections)) {
    let secs = page.sections.filter(isObj) as Record<string, unknown>[]
    const kept = secs.filter(sec => fixSection(sec) === 'keep')
    if (kept.length >= LIMITS.minSections && kept.length < secs.length) {
      notes.push(`Left out ${secs.length - kept.length} section(s) that were missing their content.`)
      secs = kept
    }
    let heroAt = secs.findIndex(sec => sec.kind === 'hero')
    if (heroAt < 0) {
      // No banner at all: turn the first opening-style section (text or call to action) into the
      // banner. Its own heading and text are kept as written; nothing is added.
      const n = secs.findIndex(sec => sec.kind === 'text' || sec.kind === 'cta')
      if (n >= 0) {
        const sec = secs[n]
        sec.kind = 'hero'
        fixSection(sec)
        heroAt = n
        notes.push('Used the opening section as the main banner.')
      }
    }
    if (heroAt > 0) {
      secs.unshift(...secs.splice(heroAt, 1))
      notes.push('Moved the main banner to the top.')
    }
    const ids = secs.map(sec => sec.id).filter((x): x is string => typeof x === 'string')
    // A button goes to the contact section if there is one, otherwise to the last section that
    // isn't the button's own section.
    const targetFor = (own: unknown) => {
      const contact = secs.find(sec => sec.kind === 'contact' && sec.id !== own && typeof sec.id === 'string')
      if (contact) return contact.id as string
      return [...ids].reverse().find(x => x !== own)
    }
    for (const sec of secs) {
      const rule = KIND_RULES[sec.kind as SectionKind]
      if (!rule || rule.link === 'none') continue
      const link = sec.link
      const target = targetFor(sec.id)
      if (isObj(link)) {
        if (typeof link.targetId !== 'string' || !ids.includes(link.targetId) || link.targetId === sec.id) {
          if (target) link.targetId = target
        }
      } else if (rule.link === 'required' && target) {
        sec.link = { label: 'Get in touch', targetId: target }
      }
    }
    page.sections = secs
  }
  if (v.kind === 'edit' && Array.isArray(v.operations)) {
    for (const op of v.operations) if (isObj(op) && op.op === 'insertSection' && isObj(op.section)) fixSection(op.section)
  }
  return notes
}

export function parseBuilderTurn(v: unknown): TurnResult {
  const issues: Issue[] = []
  if (!isObj(v)) return { ok: false, issues: ['turn must be a JSON object'] }
  switch (v.kind) {
    case 'create': {
      onlyKeys(v, ['kind', 'document', 'assumptions'], 'turn', issues)
      const document = parseDocument(v.document, issues)
      const assumptions = parseAssumptions(v, issues)
      if (document) issues.push(...semanticIssues(document))
      return issues.length || !document ? { ok: false, issues } : { ok: true, turn: { kind: 'create', document, assumptions } }
    }
    case 'edit': {
      onlyKeys(v, ['kind', 'operations', 'assumptions'], 'turn', issues)
      const raw = v.operations
      if (!Array.isArray(raw) || raw.length < 1 || raw.length > LIMITS.maxEdits) return { ok: false, issues: [...issues, `operations: 1–${LIMITS.maxEdits} required`] }
      const operations: Edit[] = []
      raw.forEach((e, n) => {
        const parsed = parseEdit(e, `operations[${n}]`, issues)
        if (parsed) operations.push(parsed)
      })
      const assumptions = parseAssumptions(v, issues)
      return issues.length ? { ok: false, issues } : { ok: true, turn: { kind: 'edit', operations, assumptions } }
    }
    case 'answer': {
      onlyKeys(v, ['kind', 'reply', 'evidenceNodeIds'], 'turn', issues)
      const reply = str(v, 'reply', 'turn', LIMITS.maxReply, issues)
      const ev = v.evidenceNodeIds
      if (!Array.isArray(ev) || ev.length > 12 || ev.some(x => typeof x !== 'string' || !ID_RE.test(x))) issues.push('evidenceNodeIds: list of section ids')
      return issues.length || reply === undefined ? { ok: false, issues } : { ok: true, turn: { kind: 'answer', reply, evidenceNodeIds: ev as string[] } }
    }
    case 'clarify': {
      onlyKeys(v, ['kind', 'question'], 'turn', issues)
      const question = str(v, 'question', 'turn', LIMITS.maxQuestion, issues)
      return issues.length || question === undefined ? { ok: false, issues } : { ok: true, turn: { kind: 'clarify', question } }
    }
    case 'unsupported': {
      onlyKeys(v, ['kind', 'reason'], 'turn', issues)
      const reason = str(v, 'reason', 'turn', LIMITS.maxReply, issues)
      return issues.length || reason === undefined ? { ok: false, issues } : { ok: true, turn: { kind: 'unsupported', reason } }
    }
    default:
      return { ok: false, issues: ['kind must be one of create, edit, answer, clarify, unsupported'] }
  }
}

/** A compact JSON description of the schema for prompts (small models need it spelled out). */
export const SCHEMA_GUIDE = `One JSON object, one of:
{"kind":"create","document":DOC,"assumptions":[text]}
{"kind":"edit","operations":[OP,...1-12],"assumptions":[text]}
{"kind":"answer","reply":text,"evidenceNodeIds":[section ids]}
{"kind":"clarify","question":text}
{"kind":"unsupported","reason":text}
DOC = {"schemaVersion":1,"name":text,"purpose":text,
 "theme":{"palette":"paper|midnight|ocean|warm|forest|rose|ink|ember","display":"sans|serif","density":"airy|compact","corners":"soft|square"},
 "page":{"id":"home","title":text,"description":text,"sections":[SECTION, 1-10 items, first is hero]}}
SECTION = {"id":"short-id","kind":K,"heading":text,"layout":L, optional "body":text, "items":[{"title":text,"body":text}], "link":{"label":text,"targetId":"other-section-id"}, "artwork":"none|abstract|geometry"}
Kinds and layouts: hero: split|centered (no items) · text: editorial|centered (body required) · services: cards|rows (1-6 items) · faq: rows (1-6 items, title=question, body=answer, no link) · gallery: cards|editorial (artwork abstract|geometry, no link) · cta: centered|split (link required) · contact: centered|editorial (body required, no items, no link)
OP = {"op":"replaceText","targetId":id,"field":"heading|body","value":text} | {"op":"setTheme","theme":THEME} | {"op":"insertSection","afterId":id|null,"section":SECTION} | {"op":"moveSection","targetId":id,"afterId":id|null} | {"op":"removeSection","targetId":id}
Headings max 120 characters, body max 800. Plain text only.`
