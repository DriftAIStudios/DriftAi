/**
 * Explicit, free-only routing. Order is fixed:
 *   1. authorised deterministic intent  → trusted function (origin = deterministic)
 *   2. user explicitly chose free cloud for this turn AND every free-only gate passed → free cloud
 *   3. local model ready/initialisable + user consented → local inference
 *   4. otherwise → honest unavailable state with safe alternatives
 * There is no silent cloud failover, no ambient provider selection, no paid path.
 */

export interface ClientFlags {
  enabled: boolean
  localAi: boolean
  freeCloudDisplay: boolean
}

/** Absent, empty or anything but the exact string "true" means off. */
export function readClientFlags(env: Record<string, unknown>): ClientFlags {
  const on = (k: string, dflt: boolean) => (env[k] === undefined || env[k] === '' ? dflt : env[k] === 'true')
  const enabled = on('VITE_DRIFT_INTELLIGENCE_ENABLED', false)
  return {
    enabled,
    localAi: enabled && on('VITE_DRIFT_LOCAL_AI', true),
    freeCloudDisplay: enabled && on('VITE_DRIFT_FREE_CLOUD_ENABLED', false),
  }
}

export type DeterministicAction = 'undo' | 'restore' | 'export' | 'stop' | 'status' | 'field_edit' | 'calculate' | 'starter'

export interface RouteState {
  flags: ClientFlags
  localSupported: boolean | null
  localReady: boolean
  localConsent: boolean
  userChoseCloud: boolean
  /** Comes from the server capabilities endpoint; false whenever unverified. */
  cloudReady: boolean
  cloudConsentForTurn: boolean
}

export type Route =
  | { kind: 'deterministic'; action: DeterministicAction }
  | { kind: 'local'; needsPrepare: boolean }
  | { kind: 'cloud' }
  | { kind: 'unavailable'; reason: string; alternatives: string[] }

export function decide(state: RouteState, deterministic: DeterministicAction | null): Route {
  if (deterministic) return { kind: 'deterministic', action: deterministic }
  if (!state.flags.enabled) return { kind: 'unavailable', reason: 'Drift Intelligence is turned off in this build.', alternatives: ['simulator', 'calculator'] }
  // The person explicitly chose the free cloud for this turn (for example on a slow device).
  const cloudOk = state.flags.freeCloudDisplay && state.userChoseCloud && state.cloudReady && state.cloudConsentForTurn
  if (cloudOk) return { kind: 'cloud' }
  if (state.flags.localAi && state.localSupported !== false && state.localConsent) return { kind: 'local', needsPrepare: !state.localReady }
  const reason = state.localSupported === false
    ? 'This device or browser cannot run the local model.'
    : !state.localConsent
      ? 'The local model is not turned on yet.'
      : 'Local AI is not available right now.'
  return { kind: 'unavailable', reason, alternatives: ['manual edits', 'local starter (not AI)', 'calculator', 'simulator'] }
}

const UNDO = /^\s*(undo|go back|revert)( (that|the last change|it))?\s*[.!]?\s*$/i
const EXPORT = /^\s*(download|export|save as html)\b/i
const STOP = /^\s*(stop|cancel)\s*[.!]?\s*$/i
const STATUS = /^\s*(status|what('?s| is) (loaded|running))\s*\??\s*$/i

/** Only exact, unambiguous commands are deterministic; everything else goes to the model. */
export function deterministicSiteIntent(text: string): DeterministicAction | null {
  if (UNDO.test(text)) return 'undo'
  if (EXPORT.test(text)) return 'export'
  if (STOP.test(text)) return 'stop'
  if (STATUS.test(text)) return 'status'
  return null
}
