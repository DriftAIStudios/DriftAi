/**
 * Bridge between the landing-page website chat (TemplateStudio) and Drift Intelligence.
 * Loaded only in builds with VITE_DRIFT_INTELLIGENCE_ENABLED=true. Uses the same validated builder
 * turn as the studio; drafts live in memory for this tab only. Never calls a server.
 */
import { ConstraintLedger } from './context.ts'
import { localProvider } from './shared.ts'
import { runBuilderTurn } from './site/builder.ts'
import { MemoryStore, randomId } from './storage.ts'

export type AiTurn =
  | { kind: 'site'; html: string; name: string; reply: string }
  | { kind: 'message'; reply: string }
  | { kind: 'failed'; reply: string }

const store = new MemoryStore()
const scope = 'landing-chat'
let projectId: string | null = null
let ledger = new ConstraintLedger()
let history: Array<{ role: 'user' | 'assistant'; text: string }> = []

export function aiReady(): boolean {
  return localProvider().readyModelId !== null
}

export function onAiChange(fn: () => void): () => void {
  return localProvider().subscribe(() => fn())
}

/** `fresh`: a new site request never inherits the previous draft or its rules. */
export async function aiTurn(text: string, signal: AbortSignal, fresh: boolean): Promise<AiTurn> {
  const provider = localProvider()
  const modelId = provider.readyModelId
  if (!modelId) return { kind: 'failed', reply: 'Turn on the on-device AI first.' }
  if (fresh || !projectId) {
    projectId = (await store.createProject(scope, text.slice(0, 60))).id
    ledger = new ConstraintLedger()
    history = []
  }
  const out = await runBuilderTurn({ provider, modelId, store, scope, projectId, userText: text, turnId: randomId('t_'), ledger, history, signal })
  const remember = (reply: string) => {
    history = [...history, { role: 'user' as const, text }, { role: 'assistant' as const, text: reply }].slice(-8)
  }
  switch (out.kind) {
    case 'committed': {
      const extra = out.assumptions.length ? ` Please check: ${out.assumptions.join(' · ')}` : ''
      const reply = `${out.reply}${extra}`
      remember(reply)
      return { kind: 'site', html: out.revision.html, name: out.revision.document.name, reply }
    }
    case 'answer':
      remember(out.reply)
      return { kind: 'message', reply: out.reply }
    case 'clarify':
      remember(out.question)
      return { kind: 'message', reply: out.question }
    case 'unsupported':
      remember(out.reason)
      return { kind: 'message', reply: `That’s outside what a static draft can do: ${out.reason}` }
    case 'failed':
      return { kind: 'failed', reply: out.code === 'canceled' ? 'Stopped. No changes applied.' : `${out.message} Nothing was changed.` }
  }
}
