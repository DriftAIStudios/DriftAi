/**
 * OPTIONAL same-origin adapter for the free cloud route. Disabled unless the public display flag
 * is on AND the user gave consent for this turn AND the server says it is ready. Even then the
 * server re-checks every gate. Never retries, never falls back silently, never suggests upgrading.
 */
import type { IntelligenceProvider, RunEvent, RunRequest } from './contracts.ts'
import type { ClientFlags } from './router.ts'

export const CLOUD_CONSENT_VERSION = 'drift-cloud-consent-1'

export interface CloudTurnConsent {
  version: string
  /** Exactly what the user saw and approved leaving the device. */
  approvedText: string
}

export class CloudProvider implements IntelligenceProvider {
  readonly origin = 'free_cloud_ai' as const
  private flags: ClientFlags
  private consent: CloudTurnConsent | null = null
  private fetchImpl: typeof fetch

  constructor(flags: ClientFlags, fetchImpl: typeof fetch = (...a) => fetch(...a)) {
    this.flags = flags
    this.fetchImpl = fetchImpl
  }

  /** Consent is single-use: it covers one turn only. */
  grantConsentForNextTurn(consent: CloudTurnConsent) {
    this.consent = consent
  }

  async prepare() {}
  async dispose() {}

  async *generate(request: RunRequest, signal: AbortSignal): AsyncGenerator<RunEvent> {
    const consent = this.consent
    this.consent = null
    if (!this.flags.freeCloudDisplay) {
      yield { kind: 'error', code: 'not_configured', retryable: false, detail: 'Free cloud AI is off.' }
      return
    }
    const outgoing = request.messages.filter(m => m.role !== 'system')
    if (!consent || consent.version !== CLOUD_CONSENT_VERSION || consent.approvedText !== outgoing.map(m => m.content).join('\n\n')) {
      yield { kind: 'error', code: 'blocked', retryable: false, detail: 'Cloud use needs your approval for this exact message.' }
      return
    }
    let res: Response
    try {
      res = await this.fetchImpl('/api/intelligence/free-chat', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', 'x-drift-request': 'intelligence' },
        body: JSON.stringify({ requestId: request.runId.replace(/[^A-Za-z0-9_-]/g, '').padEnd(8, '0').slice(0, 64), task: request.task, modelAlias: request.modelId, consentVersion: CLOUD_CONSENT_VERSION, messages: outgoing }),
        signal,
      })
    } catch {
      yield { kind: 'error', code: signal.aborted ? 'canceled' : 'offline', retryable: true }
      return
    }
    const data = (await res.json().catch(() => ({}))) as { text?: string; error?: string; message?: string }
    if (res.ok && typeof data.text === 'string') {
      yield { kind: 'complete', text: data.text, finishReason: 'stop', modelId: request.modelId, origin: 'free_cloud_ai' }
      return
    }
    const code = res.status === 429 ? 'quota' : res.status === 503 ? (data.error === 'capacity' ? 'capacity' : 'not_configured') : res.status === 504 ? 'deadline' : res.status === 403 ? 'blocked' : 'invalid_output'
    yield { kind: 'error', code, retryable: false, detail: data.message ?? 'The free cloud model is unavailable. The local model still works.' }
  }
}
