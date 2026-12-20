// OPTIONAL free-only Workers AI route. OFF unless every gate in server/intelligence/freeChat.js
// passes. With no verified session mechanism, no atomic free limiter and no reviewed neuron
// conversion wired below, it always answers 503 "not_configured" — that is intended.
import { handleFreeChat, json } from '../../../server/intelligence/freeChat.js'

export const onRequestPost = ({ request, env }) => handleFreeChat(request, env, {})
export const onRequest = () => json(405, { ok: false, error: 'method_not_allowed' })
