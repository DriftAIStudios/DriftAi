const UPSTREAM_ORIGIN = 'https://driftai-api.fly.dev';
const DEFAULT_TIMEOUT_MS = 15_000;
const LONG_TIMEOUT_MS = 90_000;

function jsonError(status, message, detail) {
  return new Response(
    JSON.stringify({ ok: false, error: message, ...(detail ? { detail } : {}) }),
    {
      status,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'access-control-allow-origin': '*',
      },
    },
  );
}

export async function onRequest(context) {
  const { request } = context;

  // Handle CORS preflight immediately without hitting upstream
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'access-control-allow-origin': request.headers.get('origin') || '*',
        'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
        'access-control-allow-headers': request.headers.get('access-control-request-headers') || 'content-type, authorization',
        'access-control-max-age': '600',
      },
    });
  }

  const url = new URL(request.url);
  const target = UPSTREAM_ORIGIN + url.pathname + url.search;
  const isLongCall = url.pathname === '/api/decision-brief' || url.pathname === '/api/bots/chat';
  const timeoutMs = isLongCall ? LONG_TIMEOUT_MS : DEFAULT_TIMEOUT_MS;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const forwardHeaders = new Headers(request.headers);
  forwardHeaders.delete('host');
  forwardHeaders.delete('cf-connecting-ip');
  forwardHeaders.delete('cf-ipcountry');
  forwardHeaders.delete('cf-ray');
  forwardHeaders.delete('cf-visitor');

  const init = {
    method: request.method,
    headers: forwardHeaders,
    signal: controller.signal,
  };

  if (!['GET', 'HEAD'].includes(request.method)) {
    init.body = await request.arrayBuffer();
  }

  try {
    const upstream = await fetch(target, init);
    const outHeaders = new Headers(upstream.headers);
    outHeaders.set('x-drift-proxy', 'cloudflare-pages');
    if (!outHeaders.has('cache-control')) {
      outHeaders.set('cache-control', 'no-store');
    }

    // Never pass HTML error pages from upstream proxies through silently
    const contentType = outHeaders.get('content-type') || '';
    if (!upstream.ok && contentType.includes('text/html')) {
      return jsonError(upstream.status, 'Upstream API returned an unexpected error page.');
    }

    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: outHeaders,
    });
  } catch (err) {
    if (err && err.name === 'AbortError') {
      return jsonError(504, `Upstream API timed out after ${Math.round(timeoutMs / 1000)}s.`);
    }
    return jsonError(502, 'Unable to reach Drift API backend.', err instanceof Error ? err.message : String(err));
  } finally {
    clearTimeout(timer);
  }
}
