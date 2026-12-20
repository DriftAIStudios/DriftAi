// Free-only Workers AI route for devices that can't run the local model well. OFF (503
// "not_configured") until every gate in server/intelligence/freeChat.js passes; setup in
// docs/intelligence/FREE_CLOUD_SETUP.md.
import { handleFreeChat, json } from '../../../server/intelligence/freeChat.js'
import { freeCloudDeps } from '../../../server/intelligence/freeCloudDeps.js'

export const onRequestPost = ({ request, env }) => handleFreeChat(request, env, freeCloudDeps(env))
export const onRequest = () => json(405, { ok: false, error: 'method_not_allowed' })
