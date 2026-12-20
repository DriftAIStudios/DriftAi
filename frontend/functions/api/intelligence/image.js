// Free AI pictures for Drift sites (Workers AI FLUX schnell, free allocation, shared D1 ledger).
// OFF (503) until every gate in server/intelligence/freeImage.js passes.
import { json } from '../../../server/intelligence/freeChat.js'
import { handleFreeImage } from '../../../server/intelligence/freeImage.js'

export const onRequestPost = ({ request, env }) => handleFreeImage(request, env)
export const onRequest = () => json(405, { ok: false, error: 'method_not_allowed' })
