import {Suspense, lazy, useEffect, useLayoutEffect, useRef, useState} from 'react'
import {ArrowUp, ArrowUpRight, Check, ChevronDown, Download, Pencil, X, Undo2, Redo2, Square, Maximize2, Minimize2, Monitor, Smartphone, Tablet, MessageCircle, Eye, Laptop} from 'lucide-react'
import {fields, siteHTML, templates, thumbnail} from './siteTemplates'
import {respond, type Page} from './siteChat'
import DriftLogo from './DriftLogo'
import SiteBoundary from './sites/SiteBoundary'
import './template-studio.css'

// The server-backed builder is separate from the local templates and off unless this build opts in.
// Even then it appears only when the server says it is ready; it never replaces or silently backs up the local flow.
const SiteBuilder = import.meta.env.VITE_SITE_BUILDER_ENABLED === 'true' ? lazy(() => import('./sites/SiteBuilder')) : null

type Line={key:number,user:boolean,text:string,version?:number}
type Revision={page:Page,id:number,anchor:string}
// Only built-in fragments can scroll a preview. No user text goes into a URL.
function sectionForEdit(before:Page|undefined,after:Page){
  if(!before||before.id!==after.id||before.genre!==after.genre)return ''
  const changed=fields.find(([k])=>before.copy[k]!==after.copy[k])?.[0]
  if(changed==='details')return '#visit'
  if(changed==='story')return '#story'
  return changed&&/^(item|body)/.test(changed)?'#offer':''
}
type Timeline={pages:Revision[],index:number}
type Job={history:Timeline,reply:string}
type View='preview'|'chat'|'large'
type Field=typeof fields[number]
const cards=templates.map(t=>({...t,image:thumbnail(t.id)}))
const empty:Timeline={pages:[],index:-1}
const units=['Coffee shop','Ceramics','Photography']


function Composer({busy,send,stop,initial=false,current}:{
  busy:boolean,send:(text:string,field?:Field)=>void,stop:()=>void,initial?:boolean,current?:Revision
}){
  const [draft,write]=useState('')
  const [edit,setEdit]=useState<{field:Field,version:number,value:string}>()
  const box=useRef<HTMLTextAreaElement>(null)
  const label=initial?'Describe your website':'Message Drift'
  const target=edit?.version===current?.id?edit:undefined
  const text=target?target.value:draft
  const max=target?target.field[2]:650
  const invalid=!text.trim()||text.length>max
  useLayoutEffect(()=>{
    const el=box.current
    if(!el)return
    el.style.height='auto'
    if(el.scrollHeight)el.style.height=el.scrollHeight+'px'
  },[text])
  useEffect(()=>{setEdit(undefined)},[current?.id])
  function post(){
    if(invalid||busy)return
    send(text.trim(),target?.field)
    setEdit(undefined)
    if(!target)write('')
    if(!initial){
      if(window.innerWidth<=860)box.current?.blur()
      else box.current?.focus({preventScroll:true})
    }
  }
  function cancel(){
    setEdit(undefined)
    box.current?.focus({preventScroll:true})
  }
  return <div className="talk-box">
    {target&&<button type="button" className="talk-target" onClick={cancel} aria-label="Cancel field selection">{target.field[1]}<X size={14}/></button>}
    <textarea ref={box} id={initial?'site-request':'site-followup'} rows={initial?2:1} aria-label={target?.field[1]||label}
      aria-describedby={initial?'site-disclosure':'talk-disclosure'} aria-invalid={text.length>max}
      placeholder={target?'Type the replacement text…':initial?'Make a website for a café called Juniper…':current?'Ask for a change…':'Describe a website…'}
      onChange={e=>target?setEdit({...target,value:e.currentTarget.value}):write(e.currentTarget.value)}
      onKeyDown={e=>{
        if(e.nativeEvent.isComposing||e.nativeEvent.keyCode===229)return
        if(e.key==='Escape'&&target){e.preventDefault();e.stopPropagation();cancel()}
        if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();if(!e.repeat)post()}
      }} value={text}/>
    <div className="talk-sendrow">
      {initial?<span className="talk-free"><DriftLogo size={18} showWordmark={false}/> Start free</span>:current?<label className="talk-fields"><Pencil size={14}/> Edit by message <ChevronDown size={14}/>
        <select disabled={busy} aria-label="Edit by message" value="" onChange={e=>{
          const field=fields.find(f=>f[1]===e.currentTarget.value)
          if(!field)return
          setEdit({field,value:current.page.copy[field[0]],version:current.id})
          box.current?.focus({preventScroll:true})
          requestAnimationFrame(()=>box.current?.select())
        }}>
          <option value="">Choose text to replace</option>
          {fields.map(([key,name])=><option key={key} value={name}>{name}</option>)}
        </select></label>:<span>Local templates</span>}
      {text.length>=max-30&&<span className="talk-count" role="status">{text.length>max?(text.length-max)+' over':max-text.length+' left'}</span>}
      {busy?<button type="button" className="talk-send" aria-label="Stop preview" title="Stop preview" onClick={stop}><Square size={16}/></button>:
        <button type="button" className="talk-send" aria-label={initial?'Send website request':'Send message'} disabled={invalid} onClick={post}><ArrowUp size={21}/></button>}
    </div>
  </div>
}

function Preview({url,pending,loaded,failed,busy,large,toggle,stop,current,upcoming}:{
  url:string,pending:string,loaded:()=>void,failed:()=>void,busy:boolean,large:boolean,toggle:()=>void,stop:()=>void,current?:Revision,upcoming?:Revision
}){
  const [width,setWidth]=useState(0)
  const [space,setSpace]=useState(0)
  const frame=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{
    const node=frame.current!
    if(typeof ResizeObserver==='undefined'){
      const measure=()=>setSpace(node.clientWidth)
      measure()
      window.addEventListener('resize',measure)
      return ()=>window.removeEventListener('resize',measure)
    }
    const observer=new ResizeObserver(([entry])=>setSpace(entry.contentRect.width))
    observer.observe(node)
    return ()=>observer.disconnect()
  },[])
  const scale=width&&space?Math.min(1,space/width):1
  const Device=width===390?Smartphone:width===768?Tablet:width?Monitor:Laptop
  const name=current?.page.copy.name||'website'
  const file=name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')||'website'
  return <section className="talk-preview" aria-label="Website preview">
    <div className="talk-bar">
      <label className="talk-size"><Device size={17}/>
        <select aria-label="Preview width" value={width} onChange={e=>setWidth(Number(e.target.value))}>
          <option value="0">Fit window</option><option value="1280">Desktop · 1280</option>
          <option value="768">Tablet · 768</option><option value="390">Phone · 390</option>
        </select><ChevronDown size={14}/>
      </label>
      <div className="talk-tools">
        {url&&!busy&&<a download={'drift-'+file+'-v'+current?.id+'.html'} href={url} aria-label="Export HTML" title="Download this draft as an HTML file"><Download size={16}/><span>Export HTML</span></a>}
        <button className="talk-expand" onClick={toggle} aria-label={large?'Shrink preview':'Enlarge preview'} title={large?'Shrink preview':'Enlarge preview'}>
          {large?<Minimize2 size={17}/>:<Maximize2 size={17}/>}
        </button>
      </div>
    </div>
    <div ref={frame} className="talk-frame" aria-busy={busy}>
      {[url,pending].filter(Boolean).map(u=><iframe key={u} sandbox="" title="Website draft" src={u+((u===pending?upcoming:current)?.anchor||'')}
        hidden={u!==url||busy} onLoad={u===pending?loaded:undefined} onError={u===pending?failed:undefined}
        style={{width:width||'100%',height:100/scale+'%',transform:'scale('+scale+')'}}/>)}
      {busy&&<div className="talk-loading">
        <DriftLogo showWordmark={false} size={36}/>
        <span role="status">{pending?'Opening preview…':'Preparing your page…'}</span>
        <div aria-hidden="true"/>
        <button type="button" onClick={stop}>Stop</button>
      </div>}
    </div>
  </section>
}

export default function TemplateStudio({onVisibility}:{onVisibility:(active:boolean)=>void}){
  const dialog=useRef<HTMLDialogElement>(null)
  const opener=useRef<HTMLElement|null>(null)
  const feed=useRef<HTMLDivElement>(null)
  const [history,setHistory]=useState(empty)
  const [lines,log]=useState<Line[]>([])
  const [job,setJob]=useState<Job|null>(null)
  const [url,setURL]=useState('')
  const [pending,prepare]=useState('')
  const [retry,setRetry]=useState<Job|null>(null)
  const [view,show]=useState<View>('chat')
  const current=history.pages[history.index]
  const sequence=useRef(0)
  const versions=useRef(0)
  const messages=useRef(0)
  const pool=useRef(new Set<string>())
  const latest=lines.at(-1)
  function release(u:string){
    if(u&&pool.current.delete(u))URL.revokeObjectURL(u)
  }
  useEffect(()=>()=>{for(const u of pool.current)release(u)},[])
  function say(text:string,user=false,version?:number){
    const line={key:++messages.current,user,text,version}
    log(prev=>[...prev.slice(-39),line])
  }
  function focusChat(){
    document.getElementById('site-followup')?.focus({preventScroll:true})
  }
  function open(){
    if(dialog.current?.open)return
    opener.current=document.activeElement as HTMLElement
    dialog.current!.showModal()
    onVisibility(true)
    requestAnimationFrame(()=>{
      if(!dialog.current?.open)return
      if(feed.current)feed.current.scrollTop=feed.current.scrollHeight
      if(window.innerWidth>860)focusChat()
      else dialog.current.querySelector<HTMLButtonElement>('.talk-close')?.focus({preventScroll:true})
    })
  }
  function abort(failed=false){
    if(!job)return
    sequence.current++
    release(pending);prepare('');setJob(null)
    show('chat');setRetry(job)
    say(failed?'Preview unavailable. Check browser permissions and try again.':'Stopped. No changes applied.')
    if(dialog.current?.open)requestAnimationFrame(()=>feed.current?.focus({preventScroll:true}))
  }
  function commit(u:string){
    if(!job||!u||pending!==u||!pool.current.has(u))return
    sequence.current++
    release(url);setURL(u);prepare('');setHistory(job.history)
    say(job.reply,false,job.history.pages[job.history.index].id);setJob(null)
  }
  useEffect(()=>{
    if(!job)return
    const token=++sequence.current
    const frame=requestAnimationFrame(()=>{
      if(token!==sequence.current)return
      try{
        const p=job.history.pages[job.history.index].page
        const html=siteHTML(p.id,p.copy,p.shade,p.general,p.genre)
        const u=URL.createObjectURL(new Blob([html],{type:'text/html;charset=utf-8'}))
        pool.current.add(u);prepare(u)
      }catch{abort(true)}
    })
    return ()=>cancelAnimationFrame(frame)
  },[job])
  useEffect(()=>{
    if(!pending)return
    const token=sequence.current
    const timer=window.setTimeout(()=>{if(sequence.current===token)abort(true)},12000)
    return ()=>window.clearTimeout(timer)
  },[pending])
  useLayoutEffect(()=>{
    if(feed.current)feed.current.scrollTop=feed.current.scrollHeight
  },[lines,job,view])
  function render(next:Job){
    setRetry(null);show('preview');setJob(next)
  }
  function selectRevision(index:number){
    if(job||!history.pages[index])return
    if(index!==history.index)render({history:{...history,index},reply:'Showing version '+history.pages[index].id+'.'})
    else {
      show('preview')
      requestAnimationFrame(()=>dialog.current?.querySelector<HTMLButtonElement>('.talk-expand')?.focus({preventScroll:true}))
    }
  }
  function send(request:string,field?:Field,fresh=false){
    if(job)return
    open();setRetry(null);say(field?field[1]+': '+request:request,true)
    // A homepage request never inherits a previous site's copy or palette.
    // The last 16 completed versions remain reachable with undo and redo.
    if(field&&current&&request===current.page.copy[field[0]]){
      show('chat');return say('That’s already in the preview.')
    }
    const {page,step,reply}=field&&current
      ?{page:{...current.page,copy:{...current.page.copy,[field[0]]:request}},step:undefined,reply:field[1]+' updated.'}
      :respond(request,fresh?undefined:current?.page)
    if(step){
      const index=history.index+step
      if(!history.pages[index]){show('chat');return say('No more changes in that direction.')}
      render({history:{...history,index},reply})
    }else if(page){
      const anchor=fresh?'':sectionForEdit(current?.page,page)
      const pages=[...history.pages.slice(0,history.index+1),{page,id:++versions.current,anchor}].slice(-16)
      render({history:{pages,index:pages.length-1},reply})
    }else {show('chat');say(reply)}
  }
  function switchView(next:View){
    show(next)
    if(next==='chat')requestAnimationFrame(()=>focusChat())
  }
  const hasPreview=!!(url||job)
  return <section id="example" className="tpl-picker" tabIndex={-1} aria-label="Start free">
    <Composer initial busy={false} send={text=>send(text,undefined,true)} stop={()=>{}}/>
    <div className="talk-prompts" role="group" aria-label="Start with a fictional example">
      {cards.map((t,i)=><button key={t.id} aria-haspopup="dialog" aria-label={t.name+' · '+units[i]} title={t.prompt} onClick={()=>send(t.prompt,undefined,true)}>
        <img alt="" src={t.image} width="36" height="30"/>{units[i]}<ArrowUpRight size={14}/></button>)}
    </div>
    <p className="talk-note" id="site-disclosure">Local templates · Fictional examples · No AI or publishing</p>
    {SiteBuilder&&<SiteBoundary><Suspense fallback={null}><SiteBuilder/></Suspense></SiteBoundary>}
    {!!lines.length&&<button className="talk-return" onClick={open}>Continue conversation →</button>}
    <dialog ref={dialog} className="talk" data-view={view} data-preview={hasPreview} aria-label="Drift website conversation" aria-describedby="talk-disclosure"
      onCancel={e=>{if(job){e.preventDefault();abort()}else if(view==='large'){e.preventDefault();show('preview')}}}
      onClose={()=>{abort();show('chat');onVisibility(false);opener.current?.focus({preventScroll:true})}}>
      <header>
        <div className="talk-title"><DriftLogo size={24}/>{current&&<span>{current.page.copy.name}</span>}</div>
        {hasPreview&&<div className="talk-switch" role="group" aria-label="Conversation view">
          <button aria-pressed={view==='chat'} onClick={()=>switchView('chat')}><MessageCircle size={14}/>Chat</button>
          <button aria-pressed={view!=='chat'} onClick={()=>switchView('preview')}><Eye size={15}/>Preview</button>
        </div>}
        <div className="talk-tools">
          {current&&<span className="talk-version">v{current.id}</span>}
          <button aria-label="Undo" title="Undo" onClick={()=>selectRevision(history.index-1)} disabled={!!job||history.index<1}><Undo2 size={17}/></button>
          <button aria-label="Redo" title="Redo" onClick={()=>selectRevision(history.index+1)} disabled={!!job||history.index+1>=history.pages.length}><Redo2 size={17}/></button>
          <button className="talk-close" aria-label="Close conversation" onClick={()=>dialog.current?.close()}><X size={21}/></button>
        </div>
      </header>
      <div className="talk-feed" ref={feed} tabIndex={0} role="region" aria-label="Messages">
        <div role="log" aria-label="Conversation" aria-live="polite">
          {lines.map(l=>{
            const index=l.version?history.pages.findIndex(v=>v.id===l.version):-1
            return <div className={l.user?'talk-me':'talk-drift'} key={l.key}>
              {!l.user&&<DriftLogo size={21} showWordmark={false}/>}<div><span className="sr-only">{l.user?'You':'Drift'} · </span>{l.text}
                {index>=0&&<button className="talk-restore" disabled={!!job} onClick={()=>selectRevision(index)}>
                  {index===history.index?<Check size={14}/>:<Eye size={14}/>}
                  {index===history.index?'Preview':'View'} v{l.version} · {history.pages[index].page.copy.name}
                </button>}
              </div></div>
          })}
        </div>
        {retry&&<button className="talk-retry" onClick={()=>render(retry)}>Try again</button>}
        {job&&<p role="status" className="talk-working">Preparing your preview…</p>}
      </div>
      {hasPreview&&<Preview url={url} current={current} upcoming={job?.history.pages[job.history.index]} pending={pending} busy={!!job} loaded={()=>commit(pending)} failed={()=>abort(true)} stop={()=>abort()}
        large={view==='large'} toggle={()=>show(view==='large'?'preview':'large')}/>}
      <footer>
        {view==='preview'&&latest&&!latest.user&&<button className="talk-latest" aria-live="polite" onClick={()=>switchView('chat')}><DriftLogo showWordmark={false} size={18}/><span>{latest.text}</span></button>}
        {current&&!job&&!retry&&history.pages.length===1&&<div className="talk-hints"><button onClick={()=>send(current.page.shade==='dark'?'Make it light':'Make it dark')}>{current.page.shade==='dark'?'Make it light':'Make it dark'}</button><button onClick={()=>send('What are the colors?')}>Show colors</button></div>}
        <Composer current={current} busy={!!job} send={send} stop={()=>abort()}/>
        <p id="talk-disclosure">Local templates · No AI or publishing · Export before leaving</p>
      </footer>
    </dialog>
  </section>
}
