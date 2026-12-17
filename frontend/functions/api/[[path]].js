export async function onRequest(context) {
  const url = new URL(context.request.url);
  const target = "https://driftai-api.fly.dev" + url.pathname + url.search;

  const init = {
    method: context.request.method,
    headers: new Headers(context.request.headers),
  };
  init.headers.delete("host");

  if (!["GET", "HEAD"].includes(context.request.method)) {
    init.body = await context.request.arrayBuffer();
  }

  const response = await fetch(target, init);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}
