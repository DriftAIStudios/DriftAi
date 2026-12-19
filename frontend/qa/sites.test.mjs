import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {createSiteClient, SiteError, validateMessage} from '../src/sites/client.ts'
import {createSiteConversation} from '../src/sites/conversation.ts'

const json=(status,body,headers={})=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json',...headers}})
const fail=(status,code,message='m',extra={})=>json(status,{error:{code,message,retryable:false,requestId:'req_x',...extra}})
const sha=bytes=>createHash('sha256').update(Buffer.from(bytes)).digest('hex')

/** A scripted server: routes are [method, path regex, handler]; every call is recorded. */
function server(routes){
  const calls=[]
  const fetch=async(url,init={})=>{
    const method=init.method||'GET'
    calls.push({url,method,headers:init.headers||{},body:init.body?JSON.parse(init.body):undefined,init})
    for(const [m,re,handle] of routes){
      if(m===method&&re.test(url))return handle({url,method,headers:init.headers||{},body:init.body?JSON.parse(init.body):undefined},calls)
    }
    return fail(404,'not_found')
  }
  return {fetch,calls}
}
const session=['GET',/\/session$/,()=>json(200,{authenticated:true,csrfToken:'csrf-1',expiresAt:1})]
const quick={sleep:async()=>{}}

test('messages are limited in UTF-16 units like the server',()=>{
  assert.equal(validateMessage('  \n'),'Write a message first.')
  assert.equal(validateMessage('🔭'.repeat(325)),null)
  assert.equal(validateMessage('🔭'.repeat(326)),'Messages can be up to 650 characters.')
})

test('writes are same-origin, carry CSRF and keep one key across transient retries',async()=>{
  let n=0
  const s=server([session,['POST',/\/projects$/,()=>++n<3?fail(503,'storage_unavailable','down'):json(201,{projectId:'p_1',revision:0,headVersion:null})]])
  const c=createSiteClient({fetch:s.fetch,...quick})
  const p=await c.createProject('2026-12')
  assert.equal(p.projectId,'p_1')
  const posts=s.calls.filter(x=>x.method==='POST')
  assert.equal(posts.length,3)
  assert.equal(new Set(posts.map(x=>x.headers['Idempotency-Key'])).size,1)
  for(const x of posts){
    assert.equal(x.headers['X-Drift-CSRF'],'csrf-1')
    assert.equal(x.init.credentials,'same-origin')
    assert.equal(x.init.redirect,'error')
    assert.ok(x.url.startsWith('/api/sites/v1/'))
  }
})

test('a network failure after sending is retried with the same key, so it cannot run twice',async()=>{
  let n=0
  const s=server([session,['POST',/\/messages$/,()=>{if(++n===1)throw new TypeError('Failed to fetch');return json(202,{jobId:'j_1',messageId:'m_1',cursor:0})}]])
  const c=createSiteClient({fetch:s.fetch,...quick})
  const r=await c.send('p_1',{clientMessageId:'c1',message:'Make it blue',baseVersion:'v_1',expectedRevision:1})
  assert.equal(r.jobId,'j_1')
  const keys=s.calls.filter(x=>x.method==='POST').map(x=>x.headers['Idempotency-Key'])
  assert.equal(keys.length,2)
  assert.equal(keys[0],keys[1])
})

test('an expired CSRF token is refreshed once; other errors surface with their codes',async()=>{
  let tokens=0,posts=0
  const s=server([
    ['GET',/\/session$/,()=>json(200,{authenticated:true,csrfToken:'csrf-'+ ++tokens,expiresAt:1})],
    ['POST',/\/cancel$/,({headers})=>++posts===1?fail(403,'csrf_invalid'):json(200,{result:'accepted',state:'cancel_requested',versionId:null,revision:1,csrf:headers['X-Drift-CSRF']})],
    ['POST',/\/restore$/,()=>fail(409,'stale_base','This draft changed in another tab.',{detail:{headVersion:'v_9',revision:9}})],
  ])
  const c=createSiteClient({fetch:s.fetch,...quick})
  const r=await c.cancel('p_1','j_1')
  assert.equal(r.csrf,'csrf-2')
  await assert.rejects(c.restore('p_1','v_1','v_2',2),e=>e instanceof SiteError&&e.code==='stale_base'&&e.status===409&&e.detail.revision===9)
})

test('a proxy page or gateway error never leaks its body and is classified',async()=>{
  const s=server([['GET',/\/capabilities$/,()=>new Response('<html>Bad gateway at upstream</html>',{status:502,headers:{'content-type':'text/html'}})],
    ['GET',/\/projects\/p_1$/,()=>new Response('<html>login</html>',{status:200,headers:{'content-type':'text/html'}})],
    ['GET',/\/projects$/,()=>fail(429,'quota_exceeded','You have used today\u2019s website requests.',{})]])
  const c=createSiteClient({fetch:s.fetch,...quick})
  await assert.rejects(c.capabilities(),e=>e.code==='unavailable'&&e.retryable&&!e.message.includes('upstream'))
  await assert.rejects(c.project('p_1'),e=>e.code==='unexpected_response')
  await assert.rejects(c.project('../etc'),e=>e.code==='invalid_id')
})

test('artifact bytes must match the version hash before anything shows them',async()=>{
  const good=new TextEncoder().encode('<!doctype html><title>x</title>')
  const digest=sha(good)
  const s=server([['GET',/\/v_good\/artifact$/,()=>new Response(good,{status:200,headers:{'content-type':'application/octet-stream','x-artifact-sha256':digest}})],
    ['GET',/\/v_bad\/artifact$/,()=>new Response(new TextEncoder().encode('<!doctype html><script>x</script>'),{status:200,headers:{'content-type':'application/octet-stream','x-artifact-sha256':digest}})]])
  const c=createSiteClient({fetch:s.fetch,...quick})
  const a=await c.artifact('p_1','v_good',digest)
  assert.equal(a.sha256,digest)
  await assert.rejects(c.artifact('p_1','v_bad',digest),e=>e.code==='artifact_mismatch')
})

function builderServer({jobStates,versionBytes,saved=null}){
  const digest=sha(versionBytes)
  let polls=0
  return server([
    ['GET',/\/capabilities$/,()=>json(200,{enabled:true,modes:['local','fixture'],status:'Test response · No live AI',reasons:[],readiness:{provider:'not_applicable',lastSuccessAt:null},limits:{messageChars:650},publish:false,retention:'Kept 30 days'})],
    session,
    ['GET',/\/projects$/,()=>json(200,{projects:saved?[{projectId:'p_1'}]:[],next:null})],
    ['POST',/\/projects$/,()=>json(201,{projectId:'p_1',revision:0,headVersion:null})],
    ['POST',/\/messages$/,()=>json(202,{jobId:'j_1',messageId:'m_1',cursor:0})],
    ['GET',/\/jobs\/j_1/,()=>json(200,jobStates[Math.min(polls++,jobStates.length-1)])],
    ['POST',/\/cancel$/,()=>json(200,{result:'accepted',state:'cancel_requested',versionId:null,revision:0})],
    ['GET',/\/versions\/v_1$/,()=>json(200,{versionId:'v_1',number:1,origin:'fixture',published:false,artifact:{sha256:digest,bytes:versionBytes.length,filename:'drift-site-v1.html'},outline:[{id:'intro',kind:'hero',heading:'Hi'}]})],
    ['GET',/\/versions\/v_1\/artifact$/,()=>new Response(versionBytes,{status:200,headers:{'content-type':'application/octet-stream','x-artifact-sha256':digest}})],
    ['GET',/\/versions$/,()=>json(200,{versions:[{versionId:'v_1',number:1,origin:'fixture'}]})],
    ['GET',/\/projects\/p_1$/,()=>json(200,{projectId:'p_1',headVersion:'v_1',headNumber:1,revision:1,activeJob:null,pendingClarification:null,...(saved||{})})],
  ])
}
const job=(state,extra={})=>({jobId:'j_1',state,terminal:['ready','answered','failed','cancelled','needs_input','unsupported','conflict'].includes(state),origin:'fixture',
  events:[{seq:1,stage:state,label:null}],cursor:1,snapshot:false,retryAfterMs:0,reply:null,replyMessageId:null,versionId:null,verified:null,headVersion:null,revision:0,published:false,error:null,...extra})
const settle=async conv=>{for(let i=0;i<50&&conv.getState().phase==='working';i++)await new Promise(r=>setTimeout(r,0))}

test('one message leads to a verified preview of the stored bytes',async()=>{
  const bytes=new TextEncoder().encode('<!doctype html><title>Telescope</title>')
  const s=builderServer({versionBytes:bytes,jobStates:[job('planning'),job('rendering'),job('ready',{versionId:'v_1',headVersion:'v_1',revision:1,verified:true,reply:'I drafted Telescope Repair Workshop.'})]})
  const conv=createSiteConversation({client:createSiteClient({fetch:s.fetch,...quick}),...quick})
  await conv.start()
  assert.equal(conv.getState().phase,'idle')
  assert.equal(conv.getState().mode,'fixture')
  assert.equal(conv.getState().statusLabel,'Test response · No live AI')
  assert.equal(conv.getState().needsConsent,true)
  assert.equal(await conv.send('Design a website for a traveling telescope repair workshop'),false,'nothing is sent before the user agrees')
  assert.equal(s.calls.filter(x=>x.method==='POST').length,0)
  assert.equal(conv.getState().lines.at(-1).role,'notice')
  conv.agree()
  assert.equal(await conv.send('Design a website for a traveling telescope repair workshop'),true)
  await settle(conv)
  const st=conv.getState()
  assert.equal(st.phase,'idle')
  assert.equal(st.preview.versionId,'v_1')
  assert.deepEqual(new Uint8Array(st.preview.bytes),bytes)
  assert.equal(st.revision,1)
  assert.equal(st.needsConsent,false)
  assert.deepEqual(st.lines.map(l=>l.role),['notice','user','drift'])
  assert.equal(st.lines[2].versionId,'v_1')
  const sent=s.calls.find(x=>x.url.endsWith('/messages'))
  assert.equal(sent.body.baseVersion,null)
  assert.equal(sent.body.expectedRevision,0)
})

test('unavailable builders say so and never fall back to a local draft',async()=>{
  const s=server([['GET',/\/capabilities$/,()=>json(200,{enabled:false,modes:['local'],status:'Local template · This tab only',reasons:['builder_off'],readiness:{provider:'not_applicable',lastSuccessAt:null},limits:{messageChars:650},publish:false,retention:null})]])
  const conv=createSiteConversation({client:createSiteClient({fetch:s.fetch,...quick}),...quick})
  await conv.start()
  assert.equal(conv.getState().phase,'unavailable')
  assert.equal(await conv.send('Make a site'),false)
  assert.equal(conv.getState().preview,null)
  assert.equal(s.calls.filter(x=>x.method==='POST').length,0)
})

test('a failed follow-up keeps the previous preview and says nothing changed',async()=>{
  const bytes=new TextEncoder().encode('<!doctype html><title>v1</title>')
  const s=builderServer({versionBytes:bytes,jobStates:[job('ready',{versionId:'v_1',headVersion:'v_1',revision:1,verified:true,reply:'Drafted.'}),
    job('failed',{headVersion:'v_1',revision:1,reply:'The model declined this request, so nothing changed.',error:{code:'refusal',message:'m',retryable:false}})]})
  const conv=createSiteConversation({client:createSiteClient({fetch:s.fetch,...quick}),...quick})
  await conv.start()
  conv.agree()
  await conv.send('Design a website')
  await settle(conv)
  assert.equal(conv.getState().preview.versionId,'v_1')
  assert.equal(await conv.send('Add something it will refuse'),true)
  await settle(conv)
  const st=conv.getState()
  assert.equal(st.phase,'idle')
  assert.equal(st.preview.versionId,'v_1','the last good version is still on screen')
  assert.deepEqual(new Uint8Array(st.preview.bytes),bytes)
  assert.equal(st.head,'v_1')
  assert.equal(st.lines.at(-1).role,'notice')
  assert.match(st.lines.at(-1).text,/nothing changed/)
})

test('stale tabs refresh to the latest head instead of resending',async()=>{
  const bytes=new TextEncoder().encode('<!doctype html><title>v1</title>')
  const base=builderServer({versionBytes:bytes,jobStates:[job('ready')]})
  const s=server([['POST',/\/messages$/,()=>fail(409,'stale_base','This draft changed in another tab. Review the latest version first.',{detail:{headVersion:'v_1',revision:1}})],
    ['POST',/\/projects$/,()=>json(201,{projectId:'p_1',revision:0,headVersion:null})]])
  const conv=createSiteConversation({client:createSiteClient({fetch:(u,i)=>((i?.method==='POST')?s:base).fetch(u,i),...quick}),...quick})
  await conv.start()
  conv.agree()
  assert.equal(await conv.send('Make it blue'),false)
  const st=conv.getState()
  assert.equal(st.head,'v_1')
  assert.equal(st.revision,1)
  assert.equal(st.preview.versionId,'v_1')
  assert.match(st.lines.find(l=>l.role==='notice').text,/another tab/)
  assert.equal(s.calls.filter(x=>x.url.endsWith('/messages')).length,1)
})

test('a reload brings back the saved draft, its messages and a job that is still running',async()=>{
  const bytes=new TextEncoder().encode('<!doctype html><title>Telescope</title>')
  const msg=(seq,actor,kind,text,versionId=null)=>({id:'m_'+seq,seq,actor,kind,text,origin:actor==='user'?null:'fixture',versionId,jobId:null,clientMessageId:null})
  const messages=[msg(1,'user','message','Design a website','v_1'),msg(2,'assistant','reply','I drafted it.','v_1'),msg(3,'user','message','Add a FAQ [fixture:slow]'),
    msg(4,'assistant','notice','Stopped. No changes applied.'),msg(5,'user','message','Add a FAQ')]
  const s=builderServer({versionBytes:bytes,saved:{messages,activeJob:{jobId:'j_1',state:'planning'}},
    jobStates:[job('planning'),job('answered',{reply:'Here is what I used.',headVersion:'v_1',revision:1})]})
  const conv=createSiteConversation({client:createSiteClient({fetch:s.fetch,...quick}),...quick})
  await conv.start()
  await settle(conv)
  const st=conv.getState()
  assert.equal(st.phase,'idle')
  assert.equal(st.projectId,'p_1')
  assert.equal(st.revision,1)
  assert.equal(st.preview.versionId,'v_1')
  assert.deepEqual(new Uint8Array(st.preview.bytes),bytes)
  assert.deepEqual(st.lines.map(l=>l.role),['user','drift','user','notice','user','drift'])
  assert.deepEqual(st.lines.map(l=>l.versionId??null),[null,'v_1',null,null,null,null])
  assert.equal(st.lines[1].number,1)
  assert.equal(st.lines.at(-1).text,'Here is what I used.')
  assert.equal(s.calls.filter(x=>x.method==='POST').length,0,'reloading writes nothing')
  assert.equal(await conv.send('Make it blue'),true)
  const sent=s.calls.find(x=>x.method==='POST'&&x.url.endsWith('/messages'))
  assert.equal(sent.body.baseVersion,'v_1')
  assert.equal(sent.body.expectedRevision,1)
  assert.equal(s.calls.filter(x=>x.method==='POST'&&/\/projects$/.test(x.url)).length,0,'the saved project is reused, not replaced')
})

const caps=['GET',/\/capabilities$/,()=>json(200,{enabled:true,modes:['local','fixture'],status:'Test response · No live AI',reasons:[],readiness:{provider:'not_applicable',lastSuccessAt:null},limits:{messageChars:650},publish:false,retention:null})]

test('if saved drafts cannot be read at start, the first message reads them again and never hides a saved draft behind a new one',async()=>{
  const bytes=new TextEncoder().encode('<!doctype html><title>Telescope</title>')
  const base=builderServer({versionBytes:bytes,saved:{messages:[]},jobStates:[job('answered',{reply:'ok',headVersion:'v_1',revision:1})]})
  let lists=0
  const s=server([['GET',/\/projects$/,()=>++lists===1?fail(500,'internal_error','Something went wrong.'):json(200,{projects:[{projectId:'p_1'}],next:null})]])
  const calls=[]
  const fetch=(u,i)=>{calls.push({url:u,method:i?.method||'GET'});return (/\/projects$/.test(u)&&(i?.method||'GET')==='GET'?s:base).fetch(u,i)}
  const conv=createSiteConversation({client:createSiteClient({fetch,...quick}),...quick})
  await conv.start()
  let st=conv.getState()
  assert.equal(st.phase,'idle')
  assert.equal(st.projectId,null)
  assert.deepEqual(st.lines.map(l=>l.role),['notice'])
  assert.match(st.lines[0].text,/Nothing is lost/)
  conv.agree()
  assert.equal(await conv.send('Design a website'),false,'the message is held back because a saved draft turned up')
  st=conv.getState()
  assert.equal(st.projectId,'p_1')
  assert.equal(st.preview.versionId,'v_1')
  assert.match(st.lines.at(-1).text,/saved draft has loaded/)
  assert.equal(calls.filter(x=>x.method==='POST').length,0,'no second project was created and nothing was sent')
  assert.equal(await conv.send('Make it blue'),true)
  assert.equal(calls.filter(x=>x.method==='POST'&&/\/projects$/.test(x.url)).length,0)
})

test('while an older version is on screen, a change is held back and the latest version is shown first',async()=>{
  const v1=new TextEncoder().encode('<!doctype html><title>one</title>'),v2=new TextEncoder().encode('<!doctype html><title>two</title>')
  const view=(id,n,bytes,heading)=>[['GET',new RegExp('/versions/'+id+'$'),()=>json(200,{versionId:id,number:n,origin:'fixture',published:false,artifact:{sha256:sha(bytes),bytes:bytes.length,filename:'drift-site-v'+n+'.html'},outline:[{id:'intro',kind:'hero',heading}]})],
    ['GET',new RegExp('/versions/'+id+'/artifact$'),()=>new Response(bytes,{status:200,headers:{'content-type':'application/octet-stream','x-artifact-sha256':sha(bytes)}})]]
  const s=server([caps,session,['GET',/\/projects$/,()=>json(200,{projects:[{projectId:'p_1'}],next:null})],
    ['GET',/\/projects\/p_1$/,()=>json(200,{projectId:'p_1',headVersion:'v_2',headNumber:2,revision:2,activeJob:null,pendingClarification:null,messages:[]})],
    ['GET',/\/versions$/,()=>json(200,{versions:[{versionId:'v_2',number:2,origin:'fixture'},{versionId:'v_1',number:1,origin:'fixture'}]})],
    ...view('v_1',1,v1,'Old heading'),...view('v_2',2,v2,'New heading'),
    ['POST',/\/messages$/,()=>json(202,{jobId:'j_1',messageId:'m_1',cursor:0})],['GET',/\/jobs\/j_1/,()=>json(200,job('answered',{reply:'ok',headVersion:'v_2',revision:2}))]])
  const conv=createSiteConversation({client:createSiteClient({fetch:s.fetch,...quick}),...quick})
  await conv.start()
  assert.equal(conv.getState().outline[0].heading,'New heading')
  assert.equal(await conv.show('v_1'),true)
  assert.equal(conv.getState().preview.number,1)
  assert.equal(conv.getState().outline[0].heading,'New heading','the heading list is for editing, so it stays on the latest version')
  assert.equal(await conv.edit('intro','heading','Changed'),false)
  assert.equal(conv.getState().preview.number,2)
  assert.match(conv.getState().lines.at(-1).text,/viewing version 1/)
  assert.equal(s.calls.filter(x=>x.method==='POST').length,0)
  assert.equal(await conv.show('v_1'),true)
  assert.equal(await conv.send('Make it blue'),false)
  assert.equal(s.calls.filter(x=>x.method==='POST').length,0)
  assert.equal(await conv.send('Make it blue'),true,'with the latest version on screen the same message goes through')
  assert.equal(s.calls.find(x=>x.method==='POST').body.baseVersion,'v_2')
})

test('sending the same message again after an unknown outcome reuses its key and message ID',async()=>{
  let posts=0
  const s=server([caps,session,['GET',/\/projects$/,()=>json(200,{projects:[],next:null})],['POST',/\/projects$/,()=>json(201,{projectId:'p_1',revision:0,headVersion:null})],
    ['POST',/\/messages$/,()=>++posts<=3?fail(503,'storage_unavailable','Saving is unavailable right now.'):json(202,{jobId:'j_1',messageId:'m_1',cursor:0})],
    ['GET',/\/jobs\/j_1/,()=>json(200,job('unsupported',{reply:'no'}))],['GET',/\/projects\/p_1$/,()=>json(200,{projectId:'p_1',headVersion:null,headNumber:null,revision:0,activeJob:null,pendingClarification:null})]])
  const conv=createSiteConversation({client:createSiteClient({fetch:s.fetch,...quick}),...quick})
  await conv.start()
  conv.agree()
  assert.equal(await conv.send('Design a website'),false,'three automatic tries failed')
  assert.equal(await conv.send('Design a website'),true,'the manual resend goes through')
  await settle(conv)
  const sent=s.calls.filter(x=>x.method==='POST'&&x.url.endsWith('/messages'))
  assert.equal(sent.length,4)
  assert.equal(new Set(sent.map(x=>x.headers['Idempotency-Key'])).size,1)
  assert.equal(new Set(sent.map(x=>x.body.clientMessageId)).size,1)
  assert.equal(await conv.send('Design a website'),true)
  const again=s.calls.filter(x=>x.method==='POST'&&x.url.endsWith('/messages')).at(-1)
  assert.notEqual(again.headers['Idempotency-Key'],sent[0].headers['Idempotency-Key'],'a message sent after a known outcome is a new request')
})

test('starting twice or disposing never doubles the conversation or keeps polling',async()=>{
  const bytes=new TextEncoder().encode('<!doctype html><title>Telescope</title>')
  const msg=(seq,actor,kind,text,versionId=null)=>({id:'m_'+seq,seq,actor,kind,text,origin:null,versionId,jobId:null,clientMessageId:null})
  const s=builderServer({versionBytes:bytes,saved:{messages:[msg(1,'user','message','Design a website','v_1'),msg(2,'assistant','reply','I drafted it.','v_1')],activeJob:{jobId:'j_1',state:'planning'}},
    jobStates:[job('planning')]})
  let waits=0
  const sleep=async()=>{waits++;await new Promise(r=>setTimeout(r,0))}
  const conv=createSiteConversation({client:createSiteClient({fetch:s.fetch,...quick}),sleep})
  const first=conv.start()
  conv.dispose()
  await conv.start()
  await first
  assert.deepEqual(conv.getState().lines.map(l=>l.text),['Design a website','I drafted it.'])
  assert.equal(conv.getState().phase,'working')
  await new Promise(r=>setTimeout(r,5))
  conv.dispose()
  await new Promise(r=>setTimeout(r,5))
  const polls=s.calls.filter(x=>/\/jobs\//.test(x.url)).length,slept=waits
  await new Promise(r=>setTimeout(r,20))
  assert.equal(s.calls.filter(x=>/\/jobs\//.test(x.url)).length,polls,'no polling after dispose')
  assert.equal(waits,slept)
})

test('deleting a draft needs the current revision, clears the screen and says when it is erased',async()=>{
  const bytes=new TextEncoder().encode('<!doctype html><title>Telescope</title>')
  const base=builderServer({versionBytes:bytes,saved:{messages:[]},jobStates:[]})
  let refuse=true
  const s=server([['DELETE',/\/projects\/p_1$/,()=>refuse?fail(409,'stale_base','This draft changed in another tab. Review the latest version first.',{detail:{headVersion:'v_1',revision:1}}):json(202,{projectId:'p_1',status:'pending_purge',purgeAfter:'2026-12-26T12:00:00Z'})]])
  const conv=createSiteConversation({client:createSiteClient({fetch:(u,i)=>(i?.method==='DELETE'?s:base).fetch(u,i),...quick}),...quick})
  await conv.start()
  assert.equal(conv.getState().projectId,'p_1')
  assert.equal(await conv.remove(),false)
  assert.equal(conv.getState().projectId,'p_1','a refused delete leaves the draft on screen')
  refuse=false
  assert.equal(await conv.remove(),true)
  assert.deepEqual(s.calls.at(-1).body,{confirm:'delete',expectedRevision:1})
  assert.ok(s.calls.at(-1).headers['Idempotency-Key'])
  const st=conv.getState()
  assert.equal(st.projectId,null)
  assert.equal(st.preview,null)
  assert.equal(st.needsConsent,true)
  assert.match(st.lines.at(-1).text,/erased from the server by 2026-12-26/)
})

test('the build screen covers a page only while a new one is being made', async () => {
  const {buildView} = await import('../src/sites/conversation.ts')
  assert.equal(buildView(null, true).mode, 'none')
  // first build: the full screen from the first moment, one step at a time
  const first = buildView('queued', false)
  assert.equal(first.mode, 'building')
  assert.equal(first.title, 'Building your website')
  assert.deepEqual(first.steps.map(s => s.state), ['now', 'next', 'next', 'next'])
  assert.deepEqual(buildView('planning', false).steps.map(s => s.state), ['done', 'now', 'next', 'next'])
  assert.deepEqual(buildView('retry_wait', false).steps.map(s => s.state), ['done', 'now', 'next', 'next'])
  assert.deepEqual(buildView('validating', false).steps.map(s => s.state), ['done', 'done', 'done', 'now'])
  // a page already exists: it stays visible while the model decides, since a question changes nothing
  assert.equal(buildView('queued', true).mode, 'thinking')
  assert.equal(buildView('planning', true).mode, 'thinking')
  assert.equal(buildView('planning', true).title, 'Planning the change…')
  const again = buildView('rendering', true)
  assert.equal(again.mode, 'building')
  assert.equal(again.title, 'Rebuilding your page')
  assert.equal(again.at, 2)
  // stopping never shows the build screen
  assert.equal(buildView('cancel_requested', false).mode, 'thinking')
  assert.equal(buildView('cancel_requested', true).title, 'Stopping…')
})
