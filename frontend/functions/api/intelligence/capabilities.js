// Safe public capability flags. Never returns secrets or raw environment values.
import { capabilities, json } from '../../../server/intelligence/freeChat.js'
import { freeCloudDeps } from '../../../server/intelligence/freeCloudDeps.js'
import { imageCapabilities } from '../../../server/intelligence/freeImage.js'
import { cloudChainCapabilities, cloudChainSelected } from '../../../server/intelligence/cloudChain.js'

export const onRequestGet = ({ env }) => {
  const base = cloudChainSelected(env) ? cloudChainCapabilities(env) : capabilities(env, freeCloudDeps(env))
  return json(200, { ...base, freeImages: imageCapabilities(env) })
}
export const onRequest = () => json(405, { ok: false, error: 'method_not_allowed' })
