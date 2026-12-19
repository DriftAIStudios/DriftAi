const cookie = '__Host-drift-session';
const upstream = 'https://driftai-api.fly.dev/api/auth/google';
const attrs = 'Path=/; Secure; HttpOnly; SameSite=Strict';
function reply(data, status=200, setCookie) {
  const headers = new Headers({'Content-Type':'application/json','Cache-Control':'no-store'});
  if(setCookie) headers.set('Set-Cookie',setCookie);
  return new Response(JSON.stringify(data),{status,headers});
}
export async function onRequest({request}) {
  const method=request.method;
  if (!['GET','POST','DELETE'].includes(method)) return reply({verified:false},405);
  if(method !== 'GET' && request.headers.get('Origin') !== new URL(request.url).origin) return reply({verified:false},403);
  const clear=`${cookie}=; ${attrs}; Max-Age=0`;
  if(method==='DELETE') return reply({ok:true},200,clear);
  try {
    const token=method==='POST' ? (await request.json()).credential : (request.headers.get('Cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(cookie+'='))?.slice(cookie.length+1);
    if(typeof token!=='string'||token.length>3800||!/^[-\w]+\.[-\w]+\.[-\w]+$/.test(token)) return reply({verified:false},401,clear);
    const result=await fetch(upstream,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({credential:token}),signal:AbortSignal.timeout(10000)});
    if(!result.ok) return reply({verified:false},result.status>=500?503:401,result.status>=500?undefined:clear);
    const data=await result.json();
    if(data.verified!==true||!data.user?.id) return reply({verified:false},401,clear);
    return reply({verified:true,user:data.user},200,method==='POST'?`${cookie}=${token}; ${attrs}; Max-Age=3600`:undefined);
  } catch {return reply({verified:false},503);}
}
