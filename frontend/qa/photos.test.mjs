import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {createSiteClient, toBase64} from '../src/sites/client.ts'
import {consentNotice, createSiteConversation} from '../src/sites/conversation.ts'
import {fitWithin, PHOTO_TARGET, PhotoProblem, prepareJpeg} from '../src/sites/photo.ts'
import {photoIntro, placeChoices, shapeLabel} from '../src/sites/photoText.ts'

const json=(status,body,headers={})=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json',...headers}})
const fail=(status,code,message='m')=>json(status,{error:{code,message,retryable:false,requestId:'req_x'}})
const sha=bytes=>createHash('sha256').update(Buffer.from(bytes)).digest('hex')
const quick={sleep:async()=>{}}
const session=['GET',/\/session$/,()=>json(200,{authenticated:true,csrfToken:'csrf-1',expiresAt:1})]

function server(routes){
  const calls=[]
  const fetch=async(url,init={})=>{
    const method=init.method||'GET'
    const call={url,method,headers:init.headers||{},body:init.body?JSON.parse(init.body):undefined}
    calls.push(call)
    for(const [m,re,handle] of routes)if(m===method&&re.test(url))return handle(call)
    return fail(404,'not_found')
  }
  return {fetch,calls}
}

/** Bytes that stand for a JPEG the browser prepared. Nothing in these tests decodes a picture. */
const jpeg=(n,fill=7)=>new Uint8Array(n).fill(fill)
const view=(n,extra={})=>({photoId:'photo_'+n,description:'Photo '+n,width:640,height:800,bytes:1000,shape:'portrait',onPage:false,sha256:sha(jpeg(1000,n)),createdAt:'2026-12-19T00:00:00Z',...extra})

test('picture bytes are sent as plain base64, whatever their size',()=>{
  const bytes=new Uint8Array(100_001).map((_,i)=>i*31%256)
  assert.equal(toBase64(bytes),Buffer.from(bytes).toString('base64'))
  assert.equal(toBase64(new Uint8Array(0)),'')
})

test('adding, listing, reading and removing a photo use the guarded same-origin routes',async()=>{
  const stored=jpeg(1000,1)
  const s=server([session,
    ['POST',/\/projects\/p_1\/photos$/,()=>json(201,{photo:view(1)})],
    ['GET',/\/projects\/p_1\/photos$/,()=>json(200,{photos:[view(1)],limit:8})],
    ['GET',/\/photos\/photo_1$/,()=>new Response(stored,{status:200,headers:{'content-type':'application/octet-stream'}})],
    ['GET',/\/photos\/photo_2$/,()=>new Response(jpeg(1000,9),{status:200,headers:{'content-type':'application/octet-stream'}})],
    ['POST',/\/photos\/photo_1\/remove$/,()=>json(200,{photoId:'photo_1',removed:true,keptInEarlierVersions:false})],
  ])
  const c=createSiteClient({fetch:s.fetch,...quick})
  const sent=jpeg(5000,3)
  assert.equal((await c.addPhoto('p_1','A round loaf',sent)).photo.photoId,'photo_1')
  const post=s.calls.find(x=>x.method==='POST')
  assert.equal(post.url,'/api/sites/v1/projects/p_1/photos')
  assert.deepEqual(post.body,{description:'A round loaf',data:Buffer.from(sent).toString('base64')})
  assert.equal(post.headers['X-Drift-CSRF'],'csrf-1')
  assert.match(post.headers['Idempotency-Key'],/^k[0-9a-f]{36}$/)
  assert.equal((await c.photos('p_1')).limit,8)
  assert.deepEqual(new Uint8Array(await c.photoBytes('p_1','photo_1',sha(stored))),stored)
  await assert.rejects(c.photoBytes('p_1','photo_2',sha(stored)),e=>e.code==='photo_mismatch','bytes that do not match the listed hash are never shown')
  assert.equal((await c.removePhoto('p_1','photo_1')).removed,true)
  const before=s.calls.length
  for(const bad of ['photo_0','../photo_1','photo_1/remove','photo_100','PHOTO_1','']){
    await assert.rejects(c.removePhoto('p_1',bad),e=>e.code==='invalid_id')
    await assert.rejects(c.photoBytes('p_1',bad,'x'),e=>e.code==='invalid_id')
    await assert.rejects(c.placePhoto('p_1',{clientMessageId:'c1',baseVersion:'v_1',expectedRevision:1,place:{node:'intro',photo:bad}}),e=>e.code==='invalid_id')
  }
  assert.equal(s.calls.length,before,'a malformed photo id never reaches the network')
})

test('a size keeps its shape, never grows and never reaches zero',()=>{
  assert.deepEqual(fitWithin(4000,3000,1600),{width:1600,height:1200})
  assert.deepEqual(fitWithin(3000,4000,1600),{width:1200,height:1600})
  assert.deepEqual(fitWithin(800,600,1600),{width:800,height:600})
  assert.deepEqual(fitWithin(10000,3,1600),{width:1600,height:1})
})

/** A stand-in for the browser's picture decoder: records what was asked and answers with a size that depends on it. */
function opener(width,height,size){
  const asked=[]
  let closed=0
  const open=async()=>({width,height,jpeg:async(w,h,q)=>{asked.push([w,h,q]);return jpeg(size(w,h,q))},close:()=>{closed++}})
  return {open,asked,closed:()=>closed}
}
const file=(type='image/jpeg',size=1000)=>({type,size})

test('a picture is made smaller, and plainer only if it must be, before it is sent',async()=>{
  const easy=opener(4000,3000,()=>200_000)
  const done=await prepareJpeg(file(),PHOTO_TARGET,easy.open)
  assert.deepEqual([done.width,done.height,done.bytes.length],[1600,1200,200_000])
  assert.deepEqual(easy.asked,[[1600,1200,0.86]])
  assert.equal(easy.closed(),1)

  const heavy=opener(4000,3000,(w,h,q)=>Math.round(w*h*q*0.5))      // fits only once it is both smaller and plainer
  const fitted=await prepareJpeg(file('image/png'),PHOTO_TARGET,heavy.open)
  assert.ok(fitted.bytes.length<=PHOTO_TARGET.maxBytes)
  assert.deepEqual(heavy.asked.slice(0,5),[[1600,1200,0.86],[1600,1200,0.78],[1600,1200,0.68],[1600,1200,0.58],[1280,960,0.86]])
  assert.deepEqual(heavy.asked.at(-1).slice(0,2),[fitted.width,fitted.height])

  const small=opener(640,480,()=>50_000)
  assert.deepEqual((await prepareJpeg(file(),PHOTO_TARGET,small.open)).width,640,'a small picture is not enlarged')
  const tight=opener(4000,3000,(w,h)=>w*h/10)
  const capped=await prepareJpeg(file(),{...PHOTO_TARGET,maxBytes:70_000},tight.open)
  assert.ok(capped.bytes.length<=70_000)
})

test('pictures that cannot be used are refused with words the person can act on',async()=>{
  const never=opener(100,100,()=>1)
  for(const type of ['image/svg+xml','image/gif','application/pdf','text/html']){
    await assert.rejects(prepareJpeg(file(type),PHOTO_TARGET,never.open),e=>e instanceof PhotoProblem&&e.message==='Choose a JPEG, PNG or WebP picture.')
  }
  await assert.rejects(prepareJpeg(file('image/jpeg',31*1024*1024),PHOTO_TARGET,never.open),e=>e instanceof PhotoProblem&&/30 MB/.test(e.message))
  assert.equal(never.asked.length,0,'a refused file is never opened')
  await assert.rejects(prepareJpeg(file(),PHOTO_TARGET,async()=>{throw new Error('decode failed: secret path /Users/x')}),
    e=>e instanceof PhotoProblem&&e.message==='This browser could not open that picture. Try a JPEG or PNG.')
  const tiny=opener(20,400,()=>10)
  await assert.rejects(prepareJpeg(file(),PHOTO_TARGET,tiny.open),e=>e instanceof PhotoProblem&&/too small/.test(e.message))
  const huge=opener(4000,3000,()=>5_000_000)
  await assert.rejects(prepareJpeg(file(),PHOTO_TARGET,huge.open),e=>e instanceof PhotoProblem&&/small enough/.test(e.message))
  assert.equal(huge.asked.length,16,'every size and quality was tried once')
  assert.equal(tiny.closed()+huge.closed(),2,'the opened picture is always released')
})

test('each photo is offered the places it is not in, and a way off the places it is in',()=>{
  const places=[{node:'intro',label:'Top of the page',photo:'photo_1'},{node:'about',label:'Beside “About”',photo:null},{node:'g1',label:'“Work”, picture 1',photo:'photo_2'}]
  assert.deepEqual(placeChoices(places,'photo_1'),[
    {value:'put:about',node:'about',photo:'photo_1',label:'Beside “About”'},
    {value:'put:g1',node:'g1',photo:'photo_1',label:'“Work”, picture 1 (replaces the photo there)'},
    {value:'off:intro',node:'intro',photo:'none',label:'Take off: Top of the page'}])
  assert.deepEqual(placeChoices(places,'photo_3').map(c=>c.value),['put:intro','put:about','put:g1'])
  assert.deepEqual(placeChoices([],'photo_1'),[])
  assert.deepEqual(['portrait','landscape','square'].map(shapeLabel),['Tall','Wide','Square'])
})

test('the words say what the model can see and what is stored',()=>{
  assert.match(photoIntro('ai'),/never sees the photo/)
  assert.doesNotMatch(photoIntro('fixture'),/AI/)
  assert.match(consentNotice('ai',null),/Photos I add are stored on Drift’s server; the AI provider gets my description of each photo, never the photo\./)
  assert.match(consentNotice('fixture',null),/any photos I add are stored on Drift’s server/)
  for(const text of [photoIntro('ai'),photoIntro('fixture'),consentNotice('ai','Kept 30 days.'),consentNotice('fixture',null)])assert.doesNotMatch(text,/—/)
})

const caps=(photos)=>({enabled:true,modes:['local','fixture'],status:'Test response · No live AI',reasons:[],readiness:{provider:'not_applicable',lastSuccessAt:null},
  limits:{messageChars:650},publish:false,retention:null,...(photos?{photos}:{})})
const photoCaps={available:true,perProject:2,maxBytes:409600,minSide:32,maxSide:4096,descriptionChars:120,format:'image/jpeg'}
const job=(state,extra={})=>({jobId:'j_1',state,terminal:['ready','answered','failed'].includes(state),origin:'direct_edit',events:[{seq:1,stage:state,label:null}],cursor:1,snapshot:false,
  retryAfterMs:0,reply:null,replyMessageId:null,versionId:null,verified:null,headVersion:null,revision:0,published:false,error:null,...extra})
const settle=async conv=>{for(let i=0;i<50&&conv.getState().phase==='working';i++)await new Promise(r=>setTimeout(r,0))}

/** A draft server that keeps a photo list and one version whose hero can show a photo. */
function draftServer({saved=false,photos=[],capabilities=caps(photoCaps),onAdd=null,onRemove=null}={}){
  const page=new TextEncoder().encode('<!doctype html><title>Bakery</title>')
  const list=[...photos]
  let hero=null,revision=1
  const s=server([
    ['GET',/\/capabilities$/,()=>json(200,capabilities)],
    session,
    ['GET',/\/projects$/,()=>json(200,{projects:saved?[{projectId:'p_1'}]:[],next:null})],
    ['POST',/\/projects$/,()=>json(201,{projectId:'p_1',revision:0,headVersion:null})],
    ['GET',/\/projects\/p_1$/,()=>json(200,{projectId:'p_1',headVersion:'v_1',headNumber:1,revision,activeJob:null,pendingClarification:null,messages:[]})],
    ['GET',/\/versions$/,()=>json(200,{versions:[{versionId:'v_1',number:1,origin:'fixture'}]})],
    ['GET',/\/versions\/v_1$/,()=>json(200,{versionId:'v_1',number:1,origin:'fixture',published:false,artifact:{sha256:sha(page),bytes:page.length,filename:'site.html'},
      outline:[{id:'intro',kind:'hero',heading:'Hi'}],photoPlaces:[{node:'intro',label:'Top of the page',photo:hero},{node:'about',label:'Beside “About”',photo:null}]})],
    ['GET',/\/versions\/v_1\/artifact$/,()=>new Response(page,{status:200,headers:{'content-type':'application/octet-stream','x-artifact-sha256':sha(page)}})],
    ['GET',/\/projects\/p_1\/photos$/,()=>json(200,{photos:list.map(p=>({...p,onPage:p.photoId===hero})),limit:2})],
    ['POST',/\/projects\/p_1\/photos$/,call=>{
      const refused=onAdd?.(call,list)
      if(refused)return refused
      const made=view(list.length+1,{description:call.body.description})
      list.push(made)
      return json(201,{photo:made})
    }],
    ['POST',/\/photos\/photo_\d+\/remove$/,call=>{
      const refused=onRemove?.(call)
      if(refused)return refused
      const id=call.url.match(/photo_\d+/)[0]
      list.splice(list.findIndex(p=>p.photoId===id),1)
      return json(200,{photoId:id,removed:true,keptInEarlierVersions:true})
    }],
    ['POST',/\/messages$/,call=>{hero=call.body.place.photo==='none'?null:call.body.place.photo;revision++;return json(202,{jobId:'j_1',messageId:'m_1',cursor:0})}],
    ['GET',/\/jobs\/j_1/,()=>json(200,job('ready',{versionId:'v_1',headVersion:'v_1',revision,verified:true,reply:'Direct edit applied: put your photo on the top of the page.'}))],
    ['GET',/\/photos\/photo_1$/,()=>new Response(jpeg(1000,1),{status:200,headers:{'content-type':'application/octet-stream'}})],
  ])
  return s
}
const conversation=s=>createSiteConversation({client:createSiteClient({fetch:s.fetch,...quick}),...quick})

test('a server without photo storage shows no photo controls and is never asked for photos',async()=>{
  for(const capabilities of [caps(null),caps({...photoCaps,available:false})]){
    const s=draftServer({saved:true,capabilities})
    const conv=conversation(s)
    await conv.start()
    assert.equal(conv.getState().photosAvailable,false)
    conv.agree()
    assert.equal(await conv.addPhoto(jpeg(1000),'A loaf'),false)
    assert.equal(s.calls.filter(x=>/photos/.test(x.url)).length,0)
    assert.equal(conv.getState().preview.versionId,'v_1','the rest of the builder is unaffected')
  }
})

test('the first photo of a new draft needs the same agreement as a first message',async()=>{
  const s=draftServer()
  const conv=conversation(s)
  await conv.start()
  assert.equal(conv.getState().photosAvailable,true)
  assert.equal(await conv.addPhoto(jpeg(1000),'A round loaf'),false)
  assert.match(conv.getState().photoNote,/Agree to the notice/)
  assert.equal(s.calls.filter(x=>x.method==='POST').length,0,'nothing is created or uploaded before the user agrees')
  conv.agree()
  assert.equal(await conv.addPhoto(jpeg(1000),'   '),false)
  assert.match(conv.getState().photoNote,/Say what the photo shows/)
  assert.equal(await conv.addPhoto(jpeg(1000),'x'.repeat(121)),false)
  assert.equal(await conv.addPhoto(jpeg(400*1024),'Too big'),false)
  assert.match(conv.getState().photoNote,/too large/)
  assert.equal(s.calls.filter(x=>x.method==='POST').length,0)
  assert.equal(await conv.addPhoto(jpeg(1000),'  A round   loaf '),true)
  const posts=s.calls.filter(x=>x.method==='POST').map(x=>x.url)
  assert.deepEqual(posts,['/api/sites/v1/projects','/api/sites/v1/projects/p_1/photos'])
  assert.equal(s.calls.find(x=>x.url.endsWith('/photos')&&x.method==='POST').body.description,'A round loaf')
  const st=conv.getState()
  assert.deepEqual([st.projectId,st.needsConsent,st.photoNote,st.photoBusy,st.photos.length],['p_1',false,null,null,1])
  assert.equal(await conv.addPhoto(jpeg(1000,2),'Second'),true)
  assert.equal(await conv.addPhoto(jpeg(1000,3),'Third'),false,'the limit is checked before anything is sent')
  assert.match(conv.getState().photoNote,/can hold 2 photos/)
  assert.equal(s.calls.filter(x=>x.url.endsWith('/photos')&&x.method==='POST').length,2)
})

test('a refused photo says why, changes nothing and leaves the builder usable',async()=>{
  const s=draftServer({saved:true,onAdd:()=>fail(409,'photo_duplicate','You already added that photo.'),onRemove:()=>fail(409,'photo_in_use','That photo is on the page. Take it off the page first.'),photos:[view(1)]})
  const conv=conversation(s)
  await conv.start()
  assert.equal(conv.getState().photos.length,1,'a reload brings the photos back')
  assert.equal(await conv.addPhoto(jpeg(1000),'Again'),false)
  assert.equal(conv.getState().photoNote,'You already added that photo.')
  assert.equal(await conv.removePhoto('photo_1'),false)
  assert.equal(conv.getState().photoNote,'That photo is on the page. Take it off the page first.')
  const st=conv.getState()
  assert.deepEqual([st.phase,st.photoBusy,st.photos.length,st.lines.length],['idle',null,1,0],'photo problems stay beside the photo controls, not in the conversation')
  conv.clearPhotoNote()
  assert.equal(conv.getState().photoNote,null)
})

test('placing a photo is a direct change to the latest version, and the list follows it',async()=>{
  const s=draftServer({saved:true,photos:[view(1)]})
  const conv=conversation(s)
  await conv.start()
  assert.deepEqual(conv.getState().places.map(p=>p.photo),[null,null])
  assert.equal(await conv.placePhoto('intro','photo_9'),false,'a photo that is not in the draft is never sent')
  assert.equal(await conv.placePhoto('nowhere','photo_1'),false)
  assert.equal(s.calls.filter(x=>x.method==='POST').length,0)
  assert.equal(await conv.placePhoto('intro','photo_1'),true)
  await settle(conv)
  const sent=s.calls.find(x=>x.url.endsWith('/messages'))
  assert.deepEqual(Object.keys(sent.body).sort(),['baseVersion','clientMessageId','expectedRevision','place'])
  assert.deepEqual([sent.body.baseVersion,sent.body.expectedRevision,sent.body.place],['v_1',1,{node:'intro',photo:'photo_1'}])
  let st=conv.getState()
  assert.equal(st.phase,'idle')
  assert.equal(st.photos[0].onPage,true)
  assert.equal(st.places[0].photo,'photo_1')
  assert.deepEqual(st.lines.map(l=>[l.role,l.text]),[['user','Photo “Photo 1” for: Top of the page'],['drift','Direct edit applied: put your photo on the top of the page.']])
  assert.equal(await conv.placePhoto('intro','none'),true)
  await settle(conv)
  st=conv.getState()
  assert.equal(st.photos[0].onPage,false)
  assert.equal(st.lines.at(-2).text,'Take the photo off: Top of the page')
  assert.equal(await conv.removePhoto('photo_1'),true)
  assert.match(conv.getState().photoNote,/Earlier versions that showed it still do/)
  assert.deepEqual(conv.getState().photos,[])
})

test('thumbnails are verified bytes, fetched once per photo',async()=>{
  const s=draftServer({saved:true,photos:[view(1),view(2)]})
  const conv=conversation(s)
  await conv.start()
  const [a,b]=await Promise.all([conv.photoBytes('photo_1'),conv.photoBytes('photo_1')])
  assert.deepEqual(new Uint8Array(a),jpeg(1000,1))
  assert.equal(a,b)
  assert.equal(s.calls.filter(x=>x.url.endsWith('/photos/photo_1')).length,1)
  assert.equal(await conv.photoBytes('photo_2'),null,'a photo that cannot be read gives no thumbnail')
  assert.equal(await conv.photoBytes('photo_7'),null)
  conv.reset()
  assert.deepEqual([conv.getState().photos.length,conv.getState().places.length],[0,0])
})
