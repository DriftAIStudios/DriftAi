/**
 * Turns an owner's rough notes into a tidy note with real numbers added. Every number comes from the engine, and no AI is involved.
 * The owner's own words are never changed. Drift's additions are kept apart, so the screen can show them in grey.
 */
import { chat, route } from './fallbackBots.ts'
import { LIMITS, outcome, round, simulate } from './fallbackEngine.ts'
import { usd } from './format.ts'
import type { BusinessType, Inputs, Metrics } from './types.ts'

export type TemplateId = 'quick' | 'week' | 'pricing' | 'supplier' | 'team'
export interface Note {
  id: string
  title: string
  body: string
  template: TemplateId
  created: number
  /** To-do lines that are ticked off. */
  done: string[]
  /** The text and numbers used the last time the owner pressed Enhance. */
  enhanced: { body: string; inputs: Inputs; type: BusinessType } | null
}
export interface Line { text: string; added?: string; from?: string; change?: Partial<Inputs> }
export interface Enhanced { summary: string; together?: Partial<Inputs>; ideas: Line[]; questions: Line[]; todos: Line[]; rest: Line[]; facts: string[] }

type Fact = 'price' | 'cushion' | 'team' | 'margin' | 'ads'
export const NOTE_TEMPLATES: Record<TemplateId, { name: string; hint: string; facts: Fact[] }> = {
  quick: { name: 'Quick note', hint: 'Write anything. For example:\n\nrent going up to $4,000\nmaybe raise prices 5%\ncall the milk supplier', facts: ['cushion'] },
  week: { name: 'Weekly check-in', hint: 'How did sales go?\nWhat changed?\nWhat will you try next week?', facts: ['cushion', 'team', 'price'] },
  pricing: { name: 'Pricing review', hint: 'What price are you thinking about?\nWhat do regulars say?\nWhen would you start?', facts: ['price', 'margin', 'cushion'] },
  supplier: { name: 'Supplier call', hint: 'What do they want to charge?\nWhat did they offer?\nWho else could you ask?', facts: ['margin', 'cushion'] },
  team: { name: 'Staff meeting', hint: 'How busy is everyone?\nWhat needs fixing?\nWho is doing what?', facts: ['team', 'cushion'] },
}

const s = (n: number, one: string) => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`

function fact(kind: Fact, i: Inputs, m: Metrics): string {
  const spare = m.break_even_units === null ? null : m.demand - m.break_even_units, t = m.next_test
  if (kind === 'margin') {
    return i.avg_price > i.unit_cost ? `You keep ${usd(i.avg_price - i.unit_cost)} of each ${usd(i.avg_price)} sale before rent and wages.`
      : `Each sale costs you ${usd(i.unit_cost)} and brings in ${usd(i.avg_price)}, so more sales will not help.`
  }
  if (kind === 'team') return `${s(m.workers_needed, 'worker')} at ${Math.round(m.worker_utilization * 100)}% busy, for ${usd(m.daily_labor_cost)} a day in wages.`
  if (kind === 'ads') return `Ads cost ${usd(i.daily_ad_spend)} a day and bring in about ${s(Math.round(i.ad_sensitivity * Math.sqrt(i.daily_ad_spend)), 'sale')}.`
  if (kind === 'price') {
    return t.daily_gain >= 1 ? `The best small price step is ${usd(t.price)}. The model expects ${usd(t.net_daily_profit)} a day, which is ${usd(t.daily_gain)} more than now.`
      : `No price within 10% of ${usd(i.avg_price)} does noticeably better.`
  }
  if (i.avg_price <= i.unit_cost || m.break_even_units === null || spare === null) return `You sell ${m.demand.toLocaleString('en-US')} a day, but at this price break-even is N/A (selling below cost).`
  return `You sell ${m.demand.toLocaleString('en-US')} a day and need ${m.break_even_units.toLocaleString('en-US')} to break even, so you are ${s(Math.abs(spare), 'sale')} ${spare < 0 ? 'short' : 'ahead'}.`
}

/** Checked in order, so "supplier raises prices" is about costs and "ad cost" is about ads. */
const FIELDS: { key: keyof Inputs; words: RegExp; show: (v: number) => string }[] = [
  { key: 'monthly_rent', words: /\b(rent|lease|landlord)\b/i, show: v => `monthly rent of ${usd(v)}` },
  { key: 'daily_ad_spend', words: /\b(ads?|advert\w*|marketing|instagram|facebook|flyers?)\b/i, show: v => `ads at ${usd(v)} a day` },
  { key: 'hourly_wage', words: /\b(wages?|hourly|pay|labou?r|salary|salaries)\b/i, show: v => `wages at ${usd(v)} an hour` },
  { key: 'unit_cost', words: /\b(suppliers?|ingredients?|wholesale|supplies|costs?)\b/i, show: v => `${usd(v)} to make each sale` },
  { key: 'avg_price', words: /\b(prices?|pricing|charge|charging)\b/i, show: v => `an average price of ${usd(v)}` },
  { key: 'shift_hours', words: /\b(shifts?|hours)\b/i, show: v => `${v}-hour shifts` },
]
const NUM = '(\\d[\\d,]*(?:\\.\\d+)?)'
const UP = /\b(rais\w*|increas\w*|up|more|hik\w*|higher|ris\w*|add|adding|extra)\b/i
const DOWN = /\b(cut\w*|lower\w*|drop\w*|reduc\w*|down|less|cheaper|decreas\w*|discount|off|fewer|shorter)\b/i
const SOMEONE_ELSE = /\b(competitors?|rivals?|next door|across the street|other (shop|place|caf[eé]|salon|gym|studio)s?|they charge|their prices?)\b/i
const num = (m: RegExpMatchArray | null) => (m ? Number(m[1].replace(/,/g, '')) : null)

/** Works out which number a phrase wants to change. Returns nothing unless it is fairly clear. */
export function readChange(text: string, i: Inputs): Partial<Inputs> | undefined {
  const field = FIELDS.find(f => f.words.test(text))
  if (!field || SOMEONE_ELSE.test(text)) return
  const now = i[field.key], up = UP.test(text), down = DOWN.test(text)
  const sign = up === down ? 0 : up ? 1 : -1
  const percent = num(text.match(new RegExp(`${NUM}\\s*(?:%|percent)`, 'i')))
  const target = num(text.match(new RegExp(`\\b(?:to|at)\\s+\\$?\\s*${NUM}(?![\\d.,]*\\d|\\s*(?:%|percent|people|customers|workers|staff|days?|weeks?|am|pm|cents?))`, 'i')))
  const cents = num(text.match(new RegExp(`${NUM}\\s*(?:cents?|¢)`, 'i')))
  const dollars = num(text.match(new RegExp(`\\$\\s*${NUM}`)))
  const hours = field.key === 'shift_hours' ? num(text.match(new RegExp(`${NUM}[\\s-]*(?:hours?|hrs?)`, 'i'))) : null
  const per = text.match(/\b(?:an?|per|each|every)\s+(day|week|month|year)\b/i)?.[1].toLowerCase()
  const convert = (v: number) =>
    field.key === 'monthly_rent' ? (per === 'year' ? v / 12 : per === 'week' ? (v * 52) / 12 : v)
      : field.key === 'daily_ad_spend' ? (per === 'month' ? v / 30 : per === 'week' ? v / 7 : per === 'year' ? v / 365 : v) : v

  let next: number | undefined
  if (/\bin half\b|\bhalv\w+/i.test(text)) next = now / 2
  else if (/\bdoubl\w+/i.test(text)) next = now * 2
  else if (percent !== null) next = sign ? now * (1 + (sign * percent) / 100) : undefined
  else if (target !== null) next = convert(target)
  else if (cents !== null) next = sign ? now + (sign * cents) / 100 : undefined
  else if (hours !== null) next = sign && hours < now / 2 ? now + sign * hours : hours
  else if (dollars !== null) {
    const v = convert(dollars)
    if (/\bby\s+\$/i.test(text) || (sign && v < now / 2)) next = sign ? now + sign * v : undefined
    else if (field.key !== 'daily_ad_spend' || per || sign) next = v // "$50 of flyers" is a bill, not a daily budget
  }
  if (next === undefined) return
  next = round(next, 2)
  const [lo, hi] = LIMITS[field.key]
  // Far from today's number usually means the phrase was about something else, like an invoice total.
  const odd = field.key !== 'daily_ad_spend' && now > 0 && (next > now * 3 || next < now / 3)
  return next === now || next < lo || next > hi || odd ? undefined : { [field.key]: next }
}

const phrases = (line: string) => line.split(/;|,(?!\d)|\s(?:and|then|but|plus)\s/i)
const changesIn = (line: string, i: Inputs) => Object.assign({}, ...phrases(line).map(p => readChange(p, i))) as Partial<Inputs>

const showChange = (change: Partial<Inputs>) => FIELDS.filter(f => change[f.key] !== undefined).map(f => f.show(change[f.key]!)).join(' and ')

function effect(i: Inputs, change: Partial<Inputs>): string {
  const a = outcome(i), b = outcome({ ...i, ...change }), month = (b.net_daily_profit - a.net_daily_profit) * 30
  const size = Math.abs(month) < 1 ? 'about the same as now' : `about ${usd(Math.abs(month), 0)} ${month > 0 ? 'more' : 'less'} a month`
  const staff = a.workers === b.workers ? '' : ` You would need ${s(b.workers, 'worker')} instead of ${a.workers}.`
  return `you would make ${usd(b.net_daily_profit)} a day, ${size}.${staff}`
}

const TODO = /^(?:\[\s?\]|to-?\s?do\b:?|action:?)\s*/i
const TASK = /^(call|email|text|message|ask|check|order|book|schedule|talk to|follow up|remember|need to|remind|find|hire|post|print|fix|send|buy|meet|get)\b/i
const QUESTION = /\?$|^(should|can|could|what|how|is|are|do|does|will|would|when|why|which)\b/i
const TOPICS: [RegExp, Fact][] = [
  [/\b(busy|tired|staff|team|wait|queue|line|rushed|burn\w*|overtime)\b/i, 'team'], [/\b(slow|quiet|dead|empty|fewer customers)\b/i, 'cushion'],
  [/\b(suppliers?|milk|beans|ingredients?|stock|delivery|margins?)\b/i, 'margin'], [/\b(ads?|instagram|facebook|flyers?|marketing)\b/i, 'ads'],
  [/\b(prices?|expensive|cheap)\b/i, 'price'],
]

export const linesOf = (body: string) => body.split('\n').map(l => l.replace(/^\s*[-*•–]\s+/, '').trim()).filter(Boolean)

export function enhance(body: string, template: TemplateId, i: Inputs): Enhanced {
  const m = simulate(i), out: Enhanced = { summary: '', ideas: [], questions: [], todos: [], rest: [], facts: [] }
  const said = new Set<string>(), together: Partial<Inputs> = {}
  let changed = 0
  // Never adds the same sentence twice.
  const once = (text: string) => (said.has(text) ? undefined : (said.add(text), text))
  for (const raw of linesOf(body)) {
    const text = raw.replace(TODO, ''), isTodo = TODO.test(raw) || TASK.test(raw)
    if (!text) continue
    const change = changesIn(text, i), line: Line = { text }
    if (Object.keys(change).length) {
      line.change = change
      line.added = `With ${showChange(change)}, ${effect(i, change)}`
      Object.assign(together, change)
      changed++
    }
    if (isTodo) out.todos.push(line)
    else if (line.change) out.ideas.push(line)
    else if (QUESTION.test(text)) {
      if (route(text) === 'cfo_bot' && !/\b(first|big picture|overall|doing|priorit\w*|profit)\b/i.test(text)) line.added = once('Your numbers alone cannot answer this one.')
      else {
        const reply = chat('auto', text, i)
        line.added = once(reply.reply)
        if (line.added) line.from = reply.role
      }
      out.questions.push(line)
    } else {
      const topic = TOPICS.find(([words]) => words.test(text))
      if (topic && !SOMEONE_ELSE.test(text)) line.added = once(fact(topic[1], i, m))
      out.rest.push(line)
    }
  }
  if (changed > 1) {
    out.together = together
    out.summary = `All of these together: ${effect(i, together)}`
  } else out.summary = `Right now you make ${usd(m.net_daily_profit)} a day, about ${usd(m.monthly_net_profit, 0)} a month.`
  out.facts = NOTE_TEMPLATES[template].facts.map(k => fact(k, i, m)).filter(f => once(f))
  return out
}

export const titleOf = (n: Note) => n.title.trim() || linesOf(n.body)[0]?.slice(0, 60) || 'New note'

const SECTIONS: [keyof Pick<Enhanced, 'ideas' | 'questions' | 'todos' | 'rest'>, string][] = [['ideas', 'What you are considering'], ['questions', 'Questions'], ['todos', 'To do'], ['rest', 'Notes']]
export { SECTIONS }

/** Plain text for pasting into an email or message. */
export function asText(n: Note): string {
  if (!n.enhanced) return `${titleOf(n)}\n\n${n.body.trim()}`
  const e = enhance(n.enhanced.body, n.template, n.enhanced.inputs)
  const parts = SECTIONS.filter(([k]) => e[k].length).map(([k, name]) =>
    `${name}\n${e[k].map(l => `${k === 'todos' ? (n.done.includes(l.text) ? '[x]' : '[ ]') : '-'} ${l.text}${l.added ? `\n  ${l.from ? `${l.from}: ` : ''}${l.added}` : ''}`).join('\n')}`)
  return [titleOf(n), e.summary, ...parts, ...(e.facts.length ? [`Numbers to know\n${e.facts.map(f => `- ${f}`).join('\n')}`] : []), 'Estimates from Drift, not a forecast.'].join('\n\n')
}

export type RecipeId = 'todos' | 'week' | 'ideas' | 'update'
export const RECIPES: { id: RecipeId; name: string; about: string }[] = [
  { id: 'todos', name: 'List my to-dos', about: 'Everything not ticked off, from all notes' },
  { id: 'week', name: 'Recap my week', about: 'What you wrote in the last 7 days' },
  { id: 'ideas', name: 'Rank my ideas', about: 'Every change in your notes, best profit first' },
  { id: 'update', name: 'Draft a team message', about: 'From the newest or open note' },
]
export interface NotesReply { text: string; refs: { id: string; title: string }[] }
const refs = (notes: Note[]) => notes.map(n => ({ id: n.id, title: titleOf(n) }))
const todosOf = (n: Note) => linesOf(n.body).filter(l => TODO.test(l) || TASK.test(l)).map(l => l.replace(TODO, '')).filter(t => t && !n.done.includes(t))

export function runRecipe(id: RecipeId, notes: Note[], open: Note | undefined, i: Inputs, now = Date.now()): NotesReply {
  const written = notes.filter(n => n.body.trim()).sort((a, b) => b.created - a.created)
  if (!written.length) return { text: 'You have no notes yet. Start one, write a few rough lines, then try this again.', refs: [] }
  if (id === 'todos') {
    const some = written.filter(n => todosOf(n).length)
    return some.length ? { text: some.flatMap(n => todosOf(n).map(t => `• ${t}`)).join('\n'), refs: refs(some) } : { text: 'Nothing left to do in your notes.', refs: [] }
  }
  if (id === 'week') {
    const recent = written.filter(n => now - n.created < 7 * 864e5)
    if (!recent.length) return { text: 'You wrote no notes in the last 7 days.', refs: [] }
    const todo = recent.reduce((sum, n) => sum + todosOf(n).length, 0)
    return { text: `${s(recent.length, 'note')} this week, with ${s(todo, 'to-do')} left.\n\n${recent.map(n => [titleOf(n), ...linesOf(n.body).map(l => l.replace(TODO, '')).filter(l => l && l.slice(0, 60) !== titleOf(n)).slice(0, 4).map(l => `• ${l}`)].join('\n')).join('\n\n')}`, refs: refs(recent) }
  }
  if (id === 'ideas') {
    const base = outcome(i).net_daily_profit
    const ideas = written.flatMap(n => linesOf(n.body).map(text => ({ n, text, change: changesIn(text, i) }))).filter(x => Object.keys(x.change).length)
      .map(x => ({ ...x, gain: round(outcome({ ...i, ...x.change }).net_daily_profit - base, 2) })).sort((a, b) => b.gain - a.gain).slice(0, 8)
    if (!ideas.length) return { text: 'I found no changes with a number in your notes. Try a line like "raise prices 5%".', refs: [] }
    return { text: `Each one on its own, against today:\n\n${ideas.map((x, k) => `${k + 1}. ${x.text}\n    ${usd(Math.abs(x.gain))} a day ${x.gain < 0 ? 'less' : 'more'}`).join('\n')}`, refs: refs([...new Set(ideas.map(x => x.n))]) }
  }
  const n = open?.body.trim() ? open : written[0], e = enhance(n.body, n.template, i)
  const list = (head: string, lines: Line[]) => (lines.length ? `\n\n${head}\n${lines.map(l => `• ${l.text}`).join('\n')}` : '')
  return { text: `Hi team, a quick update on ${titleOf(n).replace(/[.?!]+$/, '')}.${list('We are thinking about:', e.ideas)}${list('To do:', e.todos.filter(l => !n.done.includes(l.text)))}${list('Also:', e.rest)}\n\nTell me what you think.`, refs: refs([n]) }
}

export const isAboutNotes = (q: string) => /\b(notes?|to-?dos?|wrote|written|did (i|we)|last (week|time|meeting)|meetings?)\b/i.test(q)
const COMMON = new Set('about what when where which with from that this have does they them your note notes said write wrote written last week time meeting meetings were should could would there tell show find anything'.split(' '))

/** Answers a question by quoting the lines in the owner's notes that share its words. */
export function searchNotes(q: string, notes: Note[]): NotesReply {
  if (/\bto-?dos?\b/i.test(q)) return runRecipe('todos', notes, undefined, notes[0]?.enhanced?.inputs ?? ({} as Inputs))
  const words = [...new Set(q.toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? [])].filter(w => !COMMON.has(w) && !/^(the|and|for|did|any|are|was|our|all)$/.test(w)).map(w => w.replace(/(ing|es|s)$/, ''))
  const hits = notes.flatMap(n => [...(n.title.trim() ? [n.title] : []), ...linesOf(n.body)].map(text => ({ n, text, score: words.filter(w => w && text.toLowerCase().includes(w)).length })))
    .filter(h => h.score).sort((a, b) => b.score - a.score || b.n.created - a.n.created).slice(0, 6)
  if (!hits.length) return { text: words.length ? `I found nothing about that in your ${s(notes.length, 'note')}.` : 'Tell me a word to look for, such as "rent" or "supplier".', refs: [] }
  return { text: `From your notes:\n\n${hits.map(h => `• ${h.text}`).join('\n')}`, refs: refs([...new Set(hits.map(h => h.n))]) }
}
