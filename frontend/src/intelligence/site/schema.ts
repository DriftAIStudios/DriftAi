/**
 * JSON Schema for one builder turn, used for grammar-constrained decoding in WebLLM (xgrammar):
 * the model can only emit tokens that keep the output inside this shape. This makes even small
 * models produce parseable turns. It is NOT a substitute for validation: document.ts still checks
 * every field, section-specific rules, ids, links and data constraints afterwards.
 */
import { LIMITS } from '../contracts.ts'
import { CORNERS, DENSITIES, DISPLAYS, KIND_RULES, PALETTES, SECTION_KINDS } from './document.ts'

const text = (max: number) => ({ type: 'string', minLength: 1, maxLength: max })
const id = { type: 'string', pattern: '^[a-z][a-z0-9-]{0,31}$' }

const theme = {
  type: 'object',
  properties: {
    palette: { enum: [...PALETTES] },
    display: { enum: [...DISPLAYS] },
    density: { enum: [...DENSITIES] },
    corners: { enum: [...CORNERS] },
  },
  required: ['palette', 'display', 'density', 'corners'],
  additionalProperties: false,
}

const itemsOf = (min: number, max: number) => ({
  type: 'array',
  minItems: min,
  maxItems: max,
  items: { type: 'object', properties: { title: text(LIMITS.maxItemTitle), body: text(LIMITS.maxItemBody) }, required: ['title', 'body'], additionalProperties: false },
})
const link = { type: 'object', properties: { label: text(LIMITS.maxLinkLabel), targetId: id }, required: ['label', 'targetId'], additionalProperties: false }

/** One schema per section kind, built from the same KIND_RULES the validator uses, so the
 *  grammar only lets the model write fields that kind allows (and requires what it needs). */
const sectionFor = (kind: (typeof SECTION_KINDS)[number]) => {
  const r = KIND_RULES[kind]
  const properties: Record<string, unknown> = { id, kind: { const: kind }, heading: text(LIMITS.maxHeading), layout: { enum: r.layouts } }
  const required = ['id', 'kind', 'heading', 'layout']
  if (r.body !== 'none') properties.body = text(LIMITS.maxBody)
  if (r.body === 'required') required.push('body')
  if (r.items) properties.items = itemsOf(r.items[0], r.items[1])
  if (r.items && r.items[0] > 0) required.push('items')
  if (r.link !== 'none') properties.link = link
  if (r.link === 'required') required.push('link')
  if (r.artwork) properties.artwork = { enum: r.artwork }
  if (kind === 'gallery') required.push('artwork')
  return { type: 'object', properties, required, additionalProperties: false }
}
const section = { anyOf: SECTION_KINDS.map(sectionFor) }

const document = {
  type: 'object',
  properties: {
    schemaVersion: { const: 1 },
    name: text(LIMITS.maxName),
    purpose: text(LIMITS.maxPurpose),
    theme,
    page: {
      type: 'object',
      properties: {
        id,
        title: text(LIMITS.maxTitle),
        description: text(LIMITS.maxDescription),
        sections: { type: 'array', minItems: LIMITS.minSections, maxItems: LIMITS.maxSections, items: section },
      },
      required: ['id', 'title', 'description', 'sections'],
      additionalProperties: false,
    },
  },
  required: ['schemaVersion', 'name', 'purpose', 'theme', 'page'],
  additionalProperties: false,
}

const assumptions = { type: 'array', maxItems: LIMITS.maxAssumptions, items: text(LIMITS.maxAssumptionLength) }

const edit = {
  anyOf: [
    { type: 'object', properties: { op: { const: 'replaceText' }, targetId: id, field: { enum: ['heading', 'body'] }, value: text(LIMITS.maxBody) }, required: ['op', 'targetId', 'field', 'value'], additionalProperties: false },
    { type: 'object', properties: { op: { const: 'setTheme' }, theme }, required: ['op', 'theme'], additionalProperties: false },
    { type: 'object', properties: { op: { const: 'insertSection' }, afterId: { anyOf: [id, { type: 'null' }] }, section }, required: ['op', 'afterId', 'section'], additionalProperties: false },
    { type: 'object', properties: { op: { const: 'moveSection' }, targetId: id, afterId: { anyOf: [id, { type: 'null' }] } }, required: ['op', 'targetId', 'afterId'], additionalProperties: false },
    { type: 'object', properties: { op: { const: 'removeSection' }, targetId: id }, required: ['op', 'targetId'], additionalProperties: false },
  ],
}

const TURN_KINDS = {
  create: { type: 'object', properties: { kind: { const: 'create' }, document, assumptions }, required: ['kind', 'document', 'assumptions'], additionalProperties: false },
  edit: { type: 'object', properties: { kind: { const: 'edit' }, operations: { type: 'array', minItems: 1, maxItems: LIMITS.maxEdits, items: edit }, assumptions }, required: ['kind', 'operations', 'assumptions'], additionalProperties: false },
  answer: { type: 'object', properties: { kind: { const: 'answer' }, reply: text(LIMITS.maxReply), evidenceNodeIds: { type: 'array', maxItems: 12, items: id } }, required: ['kind', 'reply', 'evidenceNodeIds'], additionalProperties: false },
  clarify: { type: 'object', properties: { kind: { const: 'clarify' }, question: text(LIMITS.maxQuestion) }, required: ['kind', 'question'], additionalProperties: false },
  unsupported: { type: 'object', properties: { kind: { const: 'unsupported' }, reason: text(LIMITS.maxReply) }, required: ['kind', 'reason'], additionalProperties: false },
} as const

/**
 * Schema for the turns that make sense right now: with no site yet the model may only create,
 * clarify or decline; with a site it may edit, answer, clarify, decline, or (start over) create.
 */
export function builderTurnSchema(hasSite: boolean): string {
  const kinds = hasSite ? [TURN_KINDS.edit, TURN_KINDS.answer, TURN_KINDS.clarify, TURN_KINDS.unsupported, TURN_KINDS.create] : [TURN_KINDS.create, TURN_KINDS.clarify, TURN_KINDS.unsupported]
  return JSON.stringify({ anyOf: kinds })
}
