import { useEffect, useMemo, useRef, useState } from 'react'
import { outcome, round } from './fallbackEngine'
import type { Template } from './types'
import { usd } from './format'

/** All public templates have cent-aligned 90% and 110% endpoints. */
export default function PriceInstrument({template,price,select,lens}:{lens:number;template:Template;price:number;select:(price:number)=>void}){
  const root=useRef<HTMLDivElement>(null)
  const [width,setWidth]=useState(620)
  const [probe,setProbe]=useState<number|null>(null)
  useEffect(()=>{
    const ro=new ResizeObserver(([e])=>setWidth(Math.floor(e.contentRect.width)))
    ro.observe(root.current!)
    return ()=>ro.disconnect()
  },[])
  const start=template.inputs.avg_price, low=Math.round(90*start), high=Math.round(110*start)
  const series=useMemo(()=>Array.from({length:high-low+1},(_,i)=>{
    const price=(low+i)/100
    const input=template.inputs
    const row=outcome({...input,avg_price:price})
    const cost=round(input.monthly_rent/30+row.workers*input.hourly_wage*input.shift_hours+row.demand*input.unit_cost+input.daily_ad_spend,2)
    return {price,...row,cost}
  }),[template,low,high])
  const label=['Daily profit · USD','Demand · sales per day','Staffing · shifts per day','Daily costs · USD'][lens]
  const values=series.map(d=>[d.net_daily_profit,d.demand,d.workers,d.cost][lens])
  const money=lens===0||lens===3
  const amount=(i:number)=>money?usd(values[i]):values[i]+(lens===1?' sales':values[i]===1?' shift':' shifts')
  const min=Math.min(...values),max=Math.max(...values)
  const raw=(max-min)/4||1,power=10**Math.floor(Math.log10(raw))
  const guess=power*([1,1.5,2,2.5,3,4,5,6,8,10].find(n=>n*power>=raw)??10)
  const step=money?guess:Math.max(1,Math.ceil(guess))
  const floor=Math.floor(min/step)*step,ceil=Math.ceil(max/step)*step
  const rows=Math.round((ceil-floor)/step)||1
  const tick=(v:number)=>money?usd(v,Number.isInteger(step)?0:2):String(v)
  const left=Math.max(36,14+7*Math.max(tick(floor).length,tick(ceil).length)),right=Math.max(left+1,width-29),top=16,bottom=width<440?180:226
  const x=(i:number)=>left+i*(right-left)/(high-low)
  const y=(i:number)=>bottom-(values[i]-floor)/(step*rows)*(bottom-top)
  const index=Math.round(price*100)-low, base=Math.round(start*100)-low
  const cursor=probe??index, point=series[cursor]??series[index]
  const cols=width<440||((high-low)%4!==0)?2:4
  const line=series.map((_,i)=>i===0?'M'+x(0)+' '+y(0):lens===0?'L'+x(i).toFixed(2)+' '+y(i).toFixed(2):'H'+x(i).toFixed(2)+'V'+y(i).toFixed(2)).join(' ')
  const cliffs=series.flatMap((d,i)=>i && series[i-1].workers!==d.workers?[i]:[])
  function hit(e:React.PointerEvent<SVGSVGElement>){
    return Math.min(high-low,Math.max(0,Math.round((e.clientX-e.currentTarget.getBoundingClientRect().left-left)/(right-left)*(high-low))))
  }
  return <div className="instrument" ref={root}>
    <div className="instrument-key"><strong>{label}</strong><span>□ Baseline　● Selected</span></div>
    <svg width="100%" height={bottom+38} role="img" aria-label={label+' by price per '+template.unit+'. '+usd(price)+' gives '+amount(index)+' per day.'}
      onPointerMove={e=>setProbe(hit(e))} onPointerLeave={()=>setProbe(null)} onPointerCancel={()=>setProbe(null)}
      onPointerUp={e=>{select(series[hit(e)].price);setProbe(null)}}>
      <defs><linearGradient id="wash" x2="0" y2="1"><stop stopColor="var(--accent)" stopOpacity=".22"/><stop offset="1" stopColor="var(--accent)" stopOpacity="0"/></linearGradient></defs>
      {Array.from({length:rows+1},(_,i)=>{
        const h=bottom-i*(bottom-top)/rows
        return <g key={i}><path d={`M${left} ${h}H${right}`} stroke="var(--rail)" strokeDasharray={i?'2 4':''}/><text x={left-9} y={h+4} textAnchor="end">{tick(floor+i*step)}</text></g>
      })}
      {Array.from({length:cols+1},(_,i)=>{
        const n=(high-low)*i/cols
        return <g key={i}><path d={`M${x(n)} ${top}V${bottom+5}`} stroke="var(--line)"/><text x={x(n)} y={bottom+23} textAnchor="middle">{usd((low+n)/100)}</text></g>
      })}
      <path d={line+' V'+bottom+' H'+left+' Z'} fill="url(#wash)"/>
      <path d={line} fill="none" stroke="var(--accent)" strokeWidth="2.1" strokeLinejoin="round"/>
      {cliffs.map(i=><g key={i}><path d={`M${x(i)} ${top}V${bottom}`} stroke="var(--soft)" strokeDasharray="2 4"/><path fill="var(--ink)" d={`M${x(i)} ${top}l-4 -6h8Z`}/></g>)}
      <path d={`M${x(cursor)} ${top}V${bottom}`} stroke="var(--soft)"/>
      <rect x={x(base)-5} y={y(base)-5} width="10" height="10" fill="var(--panel)" stroke="var(--ink)" strokeWidth="1.5"/>
      <circle cx={x(index)} cy={y(index)} r={base===index?3:5} stroke="var(--panel)" fill="var(--accent)"/>
      {probe!==null&&<circle cx={x(cursor)} cy={y(cursor)} r="4" fill="var(--ink)"/>}
    </svg>
    <div className="reading" aria-live="polite">{probe===null?'Selected':'Inspect'} · {usd(point.price)} / {template.unit}　{amount(cursor)} / day</div>
    {cliffs.filter(i=>index===i||index===i-1).map(i=>{
      const a=series[i-1],b=series[i],saved=(a.workers-b.workers)*template.inputs.hourly_wage*template.inputs.shift_hours
      const change=round(b.net_daily_profit-a.net_daily_profit,2)
      return <div className="shift-note" key={i} role="status"><b>{usd(a.price)} → {usd(b.price)} · {change>0?'+':''}{usd(change)} profit/day</b>
        {a.demand} → {b.demand} sales. At {template.inputs.capacity_per_worker} sales per shift, staffing falls from {a.workers} to {b.workers}. Wages drop {usd(saved)}. This assumes whole shifts can be cut.</div>
    })}
    <p>{cliffs.length?cliffs.map(i=>'▼ '+usd(series[i].price)+' · '+series[i-1].workers+' → '+series[i].workers+' staff').join('　'):'No staffing change in this range.'}　Each cent is modeled. Whole sales cause small steps.</p>
  </div>
}
