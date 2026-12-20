/**
 * JSON Schema for one builder turn, used for grammar-constrained decoding in WebLLM (xgrammar):
 * the model can only emit tokens that keep the output inside this shape. This makes even small
 * models produce parseable turns. It is NOT a substitute for validation: document.ts still checks
 * every field, section-specific rules, ids, links and data constraints afterwards.
 */
import { LIMITS } from '../contracts.ts'
import { ARTWORK, CORNERS, DENSITIES, DISPLAYS, PALETTES, SECTION_KINDS } from './document.ts'

const text = (max: number) => ({ type: 'string', minLength: 1, maxLength: max })
const id = { type: 'string', pattern: '^[a-z][a-z0-9-]{0,31}$' }
const ALL_LAYOUTS = ['split', 'centered', 'editorial', 'cards', 'rows']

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

const section = {
  type: 'object',
  properties: {
    id,
    kind: { enum: [...SECTION_KINDS] },
    heading: text(LIMITS.maxHeading),
    body: text(LIMITS.maxBody),
    layout: { enum: ALL_LAYOUTS },
    items: {
      type: 'array',
      minItems: 1,
      maxItems: LIMITS.maxItems,
      items: { type: 'object', properties: { title: text(LIMITS.maxItemTitle), body: text(LIMITS.maxItemBody) }, required: ['title', 'body'], additionalProperties: false },
    },
    link: { type: 'object', properties: { label: text(LIMITS.maxLinkLabel), targetId: id }, required: ['label', 'targetId'], additionalProperties: false },
    artwork: { enum: [...ARTWORK] },
  },
  required: ['id', 'kind', 'heading', 'layout'],
  additionalProperties: false,
}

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
