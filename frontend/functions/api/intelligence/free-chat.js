// Free cloud AI route. Two free-only engines, chosen on Cloudflare with DRIFT_CLOUD_PROVIDER:
//   groq  → gpt-oss-120b on Groq's FREE plan (no payment method; over-limit is HTTP 429, never a bill)
//           setup: docs/intelligence/CLOUD_SETUP.md
//   else  → Workers AI free allocation with a D1 ledger; setup: docs/intelligence/FREE_CLOUD_SETUP.md
// Both stay OFF (503 "not_configured") until every gate passes.
import { handleFreeChat, json } from '../../../server/intelligence/freeChat.js'
import { freeCloudDeps } from '../../../server/intelligence/freeCloudDeps.js'
import { handleGroqChat } from '../../../server/intelligence/groqFree.js'

export const onRequestPost = ({ request, env }) => (env && env.DRIFT_CLOUD_PROVIDER === 'groq' ? handleGroqChat(request, env) : handleFreeChat(request, env, freeCloudDeps(env)))
export const onRequest = () => json(405, { ok: false, error: 'method_not_allowed' })
