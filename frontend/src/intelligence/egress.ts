/**
 * Network egress rules for the inference worker. Local inference never sends prompt text anywhere;
 * the only allowed requests are GETs for pinned, public model artifacts from reviewed prefixes.
 */

export function isAllowedArtifactRequest(rawUrl: string, method: string, prefixes: ReadonlyArray<string>): boolean {
  if (method.toUpperCase() !== 'GET' && method.toUpperCase() !== 'HEAD') return false
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return false
  }
  if (url.protocol !== 'https:' || url.username || url.password) return false
  // Query strings are not used by WebLLM artifact fetches; refusing them stops data smuggling.
  if (url.search || url.hash) return false
  const href = url.href
  return prefixes.some(p => href.startsWith(p) && !href.slice(p.length).split('/').some(seg => seg === '..' || seg === '.'))
}

/** Wrap a fetch implementation so only allowed artifact requests leave the worker. */
export function guardFetch(inner: typeof fetch, prefixes: ReadonlyArray<string>, onBlocked?: (url: string) => void): typeof fetch {
  return (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const method = init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET')
    if (init?.body !== undefined && init?.body !== null) {
      onBlocked?.(url)
      return Promise.reject(new TypeError('Drift Intelligence: request bodies are not allowed from the model worker'))
    }
    if (!isAllowedArtifactRequest(url, method, prefixes)) {
      onBlocked?.(url)
      return Promise.reject(new TypeError('Drift Intelligence: blocked a request outside the reviewed model artifact hosts'))
    }
    return inner(input, init)
  }
}
