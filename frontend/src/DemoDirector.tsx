import { useEffect, useMemo, useRef, useState } from 'react'
import { Pause, Play, RotateCcw } from 'lucide-react'
import type { Bot, Template, Simulation } from './types'
import BotAvatar from './BotAvatar'
import { outcome, round } from './fallbackEngine'
import { usd } from './ui'

export function useDemo(template:Template,base:Simulation) {
  const start=template.inputs.avg_price
  const [offset,setOffset]=useState(0)
  const [step,setStep]=useState<number|null>(null)
  const [running,setRunning]=useState(false)
  const scenes=useMemo(()=>{
    const change=base.labor_cliffs.filter(c=>c.price-.01>=start*.9 && c.price<=start*1.1)
      .sort((a,b)=>b.profit_jump-a.profit_jump)[0]
    return [
      {name:'Baseline',price:start},
      {name:'Raise 10%',price:round(start*1.1,2)},
      ...(change ? [{name:'Before shift',price:round(change.price-.01,2)},{name:'One cent more',price:change.price}]
        : [{name:'Lower 10%',price:round(start*.9,2)},{name:'Raise 5%',price:round(start*1.05,2)}])
    ]
  },[base,start])
  useEffect(()=>{
    if(!running || step===null)return
    const timer=window.setTimeout(()=>{
      if(step===scenes.length-1)setRunning(false)
      else setStep(step+1)
    },3500)
    return ()=>clearTimeout(timer)
  },[step,running,scenes])
  const price=step===null ? round(start*(1+offset/100),2) : scenes[step].price
  const adjust=(v:number)=>{setStep(null);setRunning(false);setOffset(v)}
  const select=(n:number)=>{setRunning(false);setStep(n)}
  const play=()=>{
    if(running){setRunning(false);return}
    if(step===null || step===scenes.length-1)setStep(0)
    setRunning(true)
  }
  return {price,step,running,scenes,play,select,adjust,adjustment:step===null?offset:100*(price/start-1)}
}

export function TourControls({demo}:{demo:ReturnType<typeof useDemo>}) {
  const {step,running,scenes,play,select}=demo
  const list=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    const node=list.current
    if(!node)return
    const active=node.children[step??0] as HTMLElement
    if(active && node.scrollWidth>node.clientWidth) node.scrollTo({left:active.offsetLeft-(node.clientWidth-active.offsetWidth)/2,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})
  },[step])
  return <div className="demo-controls">
    <button className="tour-play" onClick={play}>{running?<Pause size={14}/>:step===3?<RotateCcw size={14}/>:<Play size={14}/>}{running?'Pause':step===3?'Replay demo':step===null?'Play demo':'Resume'}</button>
    <div ref={list} className="scene-list" role="group" aria-label="Example price scenarios">
      {scenes.map((s,i)=><button key={i} onClick={()=>select(i)} aria-pressed={step===i || (step===null && demo.price===s.price)} aria-label={s.name+" "+usd(s.price)} title={s.name+' · '+usd(s.price)}><span className="scene-node" aria-hidden="true"/><span>{s.name}</span><strong>{usd(s.price)}</strong></button>)}
    </div>
  </div>
}

export function DemoInsight({demo,template,bot}:{demo:ReturnType<typeof useDemo>;template:Template;bot?:Bot}) {
  const {price,step,scenes}=demo
  const beforePrice=step===3 && scenes[3].name==='One cent more'?scenes[2].price:template.inputs.avg_price
  const before=outcome({...template.inputs,avg_price:beforePrice})
  const after=outcome({...template.inputs,avg_price:price})
  const profit=round(after.net_daily_profit-before.net_daily_profit,2)
  const sales=after.demand-before.demand
  const workers=after.workers-before.workers
  const text=step===3 && scenes[3].name==='One cent more'
    ? `At ${usd(beforePrice)}, the model needs ${before.workers} workers. At ${usd(price)}, it needs ${after.workers}. With sales and wages combined, daily profit changes by ${usd(profit)}.`
    : price===beforePrice ? `At ${usd(price)} per ${template.unit}, each sale contributes ${usd(price-template.inputs.unit_cost)} before wages, rent and ads. Try a price change to see what happens.`
    : `${sales===0?'The same sales volume':Math.abs(sales)+(sales>0?' more':' fewer')+' sales'} and ${workers===0?'the same staffing':Math.abs(workers)+(workers>0?' more':' fewer')+' worker'+(Math.abs(workers)===1?'':'s')}. Daily profit ${profit===0?'stays the same':(profit>0?'rises':'falls')+' by '+usd(Math.abs(profit))} versus ${usd(beforePrice)}.`
  return <div className="demo-insight" aria-live="polite" aria-atomic="true">
    {bot && <BotAvatar key={step} bot={bot} size={65}/>}
    <div><strong>{bot?.role ?? 'Scenario breakdown'}</strong><p>{text}</p></div>
    {beforePrice!==price && <div className="demo-delta" aria-label="Daily profit comparison">
      {[[beforePrice,before.net_daily_profit],[price,after.net_daily_profit]].map(([x,y],i)=>
        <div key={i}><span>{usd(x)}</span><i aria-hidden="true"><b style={{width:Math.abs(y)/Math.max(1,Math.abs(before.net_daily_profit),Math.abs(after.net_daily_profit))*100+'%',background:y<0?'var(--bad)':i?'var(--sky)':'var(--faint)'}}/></i><strong>{usd(y)}</strong></div>)}
    </div>}
  </div>
}
