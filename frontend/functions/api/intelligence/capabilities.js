// Safe public capability flags. Never returns secrets or raw environment values.
import { capabilities, json } from '../../../server/intelligence/freeChat.js'
import { freeCloudDeps } from '../../../server/intelligence/freeCloudDeps.js'

export const onRequestGet = ({ env }) => json(200, capabilities(env, freeCloudDeps(env)))
export const onRequest = () => json(405, { ok: false, error: 'method_not_allowed' })
