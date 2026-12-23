/**
 * Bridge between the landing-page website chat (TemplateStudio) and Drift Intelligence.
 * Loaded only in builds with VITE_DRIFT_INTELLIGENCE_ENABLED=true. Uses the same validated builder
 * turn as the studio; drafts live in memory for this tab only.
 * Two engines: Drift Cloud AI (free plan, best quality, only after the user turns it on) and the
 * on-device model. If the cloud's free allowance is used up or it fails, the same turn is retried
 * once on the on-device model when that's loaded; otherwise the user is told plainly.
 */
import { ConstraintLedger } from './context.ts'
import { cloudAliasOn, cloudTurnProvider, localProvider, onCloudChange, picturesOn } from './shared.ts'
import { makePictures, cachedPictures, picturesReply } from './images.ts'
import { renderSite } from './site/renderer.ts'
import type { Edit, Question, SiteDocument } from './site/document.ts'
import { commitDocument, designEdit, runBuilderTurn } from './site/builder.ts'
import { MemoryStore, randomId } from './storage.ts'

export type AiTurn =
  | { kind: 'site'; html: string; name: string; reply: string; engine: string; doc: SiteDocument }
  | { kind: 'message'; reply: string }
  | { kind: 'questions'; reply: string; questions: Question[] }
  | { kind: 'failed'; reply: string }

const store = new MemoryStore()
const scope = 'landing-chat'
let projectId: string | null = null
let ledger = new ConstraintLedger()
let history: Array<{ role: 'user' | 'assistant'; text: string }> = []

let cloudExhausted = false
let lastDoc: SiteDocument | null = null
// Drift asked questions before the first draft: the next message answers them, in the same project.
let awaitingAnswers = false
let asked = false

/** Keeps this module in step with the version on screen: after an undo the next change starts from
 *  what the person sees, and with no site on screen a finished project is never edited unseen. */
async function show(doc: SiteDocument | null) {
  if (!projectId) return
  if (!doc) {
    if (lastDoc) projectId = null
    return
  }
  if (JSON.stringify(doc) === JSON.stringify(lastDoc)) return
  await commitDocument(store, scope, projectId, doc, ledger, 'Went back to an earlier version.')
  lastDoc = doc
}

const htmlWithPictures = (doc: SiteDocument, plain: string) => {
  const kept = picturesOn() ? cachedPictures(doc) : new Map<string, string>()
  return kept.size ? renderSite(doc, kept) : plain
}

/** A choice from the design panel. Runs on this device, no AI and no waiting. */
export async function aiDesign(operations: Edit[], doc: SiteDocument): Promise<{ html: string; name: string; reply: string; doc: SiteDocument } | null> {
  await show(doc)
  if (!projectId) return null
  const rev = await designEdit(store, scope, projectId, operations, ledger)
  if (!rev) return null
  lastDoc = rev.document
  history = [...history, { role: 'user' as const, text: 'Changed the design in the design panel.' }, { role: 'assistant' as const, text: rev.summary }].slice(-8)
  return { html: htmlWithPictures(rev.document, rev.html), name: rev.document.name, reply: rev.summary, doc: rev.document }
}

export function aiReady(): boolean {
  return (cloudAliasOn() !== null && !cloudExhausted) || localProvider().readyModelId !== null
}

/** Which engine the next message will use, for honest labels in the chat. */
export function aiEngine(): 'cloud' | 'local' | null {
  if (cloudAliasOn() !== null && !cloudExhausted) return 'cloud'
  return localProvider().readyModelId ? 'local' : null
}

export function onAiChange(fn: () => void): () => void {
  const a = localProvider().subscribe(() => fn())
  const b = onCloudChange(fn)
  return () => {
    a()
    b()
  }
}

/** `fresh`: a new site request never inherits the previous draft or its rules. `doc`: the site on
 *  screen, or null while there is only conversation (which carries on, so Drift remembers it). */
export async function aiTurn(text: string, signal: AbortSignal, fresh: boolean, doc: SiteDocument | null): Promise<AiTurn> {
  const local = localProvider()
  const alias = cloudExhausted ? null : cloudAliasOn()
  const useCloud = alias !== null
  if (!useCloud && !local.readyModelId) return { kind: 'failed', reply: cloudExhausted ? 'Today’s free Drift Cloud AI is used up. Turn on the on-device AI to keep going.' : 'Turn on Drift AI first.' }
  await show(doc)
  if ((fresh && !awaitingAnswers) || !projectId) {
    projectId = (await store.createProject(scope, text.slice(0, 60))).id
    ledger = new ConstraintLedger()
    history = []
    lastDoc = null
    asked = false
  }
  const run = (cloud: boolean) =>
    runBuilderTurn({ provider: cloud ? cloudTurnProvider() : local, modelId: cloud ? alias! : local.readyModelId!, store, scope, projectId: projectId!, userText: text, turnId: randomId('t_'), ledger, history, signal, asked })
  let out = await run(useCloud)
  if (useCloud && out.kind === 'failed' && out.code !== 'canceled' && out.code !== 'rejected') {
    if (out.code === 'quota') cloudExhausted = true
    if (local.readyModelId) out = await run(false)
    else if (out.code === 'quota') return { kind: 'failed', reply: 'Today’s free Drift Cloud AI is used up. Turn on the on-device AI to keep going.' }
  }
  const remember = (reply: string) => {
    history = [...history, { role: 'user' as const, text }, { role: 'assistant' as const, text: reply }].slice(-8)
  }
  switch (out.kind) {
    case 'committed': {
      awaitingAnswers = false
      const extra = out.assumptions.length ? ` Please check: ${out.assumptions.join(' · ')}` : ''
      const reply = `${out.reply}${extra}`
      remember(reply)
      lastDoc = out.revision.document
      // Keep pictures already made for sections that didn't change.
      const html = htmlWithPictures(lastDoc, out.revision.html)
      return { kind: 'site', html, name: out.revision.document.name, reply, doc: lastDoc, engine: out.origin === 'free_cloud_ai' ? 'Drift Cloud AI' : 'On-device AI' }
    }
    case 'answer':
      remember(out.reply)
      return { kind: 'message', reply: out.reply }
    case 'clarify':
      if (out.questions?.length) {
        awaitingAnswers = true
        asked = true
        remember(`${out.question}\n${out.questions.map(q => `- ${q.ask}`).join('\n')}`)
        return { kind: 'questions', reply: out.question, questions: out.questions }
      }
      remember(out.question)
      return { kind: 'message', reply: out.question }
    case 'unsupported':
      remember(out.reason)
      return { kind: 'message', reply: `That’s outside what a static draft can do: ${out.reason}` }
    case 'failed':
      if (out.code === 'canceled') return { kind: 'failed', reply: 'Stopped. No changes applied.' }
      // Say what tripped the check when it's a made-up detail, so the person knows what to add.
      if (out.code === 'rejected' && out.issues?.some(i => i.startsWith('invented'))) {
        return { kind: 'failed', reply: 'The draft added a price, phone number, email or address you didn’t give, so Drift kept it off your site. Type the real one if you want it shown, or send your message again.' }
      }
      return { kind: 'failed', reply: /nothing was changed/i.test(out.message) ? out.message : `${out.message} Nothing was changed.` }
  }
}

/** After a site is shown: make AI pictures for it (if turned on). Returns a new version with the
 *  pictures, or null when there's nothing new to show. */
export async function aiPictures(signal: AbortSignal, onProgress?: (done: number, total: number) => void): Promise<{ html: string; name: string; reply: string; doc: SiteDocument } | null> {
  if (!picturesOn() || !lastDoc) return null
  const doc = lastDoc
  const had = new Set(cachedPictures(doc).keys())
  const r = await makePictures(doc, signal, onProgress)
  if (signal.aborted || r.images.size === 0 || r.images.size === had.size) return r.note ? { html: '', name: doc.name, reply: r.note, doc } : null
  const reply = picturesReply(doc, had, r.images, r.note)
  return { html: renderSite(doc, r.images), name: doc.name, reply, doc }
}
