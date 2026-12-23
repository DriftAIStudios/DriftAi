/** The advisor chat's link to Drift AI: the free cloud when the person turned it on, or the model on
 *  this device. Loaded only in builds with Drift AI. Conversations live in memory for this tab. */
import { ADVISORS } from '../advisors.ts'
import type { BotId } from '../types.ts'
import { AdvisorSession, type AdvisorReply } from './advisors/session.ts'
import { cloudAliasOn, cloudTurnProvider, localProvider, onCloudChange } from './shared.ts'

export type AdvisorEngine = 'cloud' | 'local' | null
export function advisorEngine(): AdvisorEngine {
  return cloudAliasOn() !== null ? 'cloud' : localProvider().readyModelId ? 'local' : null
}

export function onAdvisorEngine(fn: () => void): () => void {
  const a = localProvider().subscribe(() => fn())
  const b = onCloudChange(fn)
  return () => {
    a()
    b()
  }
}

const sessions = new Map<BotId, AdvisorSession>()
export function forgetAdvisor(id: BotId) {
  sessions.delete(id)
}

export async function askAdvisor(id: BotId, name: string, text: string, signal: AbortSignal): Promise<AdvisorReply> {
  const session = sessions.get(id) ?? new AdvisorSession()
  sessions.set(id, session)
  const { covers, leaves } = ADVISORS[id]
  const alias = cloudAliasOn()
  const local = localProvider()
  return session.ask(id, text, {
    provider: alias ? cloudTurnProvider() : local.readyModelId ? local : null,
    modelId: alias ?? local.readyModelId,
    signal,
    persona: { name, covers, leaves },
  })
}
