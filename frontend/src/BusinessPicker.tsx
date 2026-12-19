import { useId, useRef } from 'react'
import { ArrowRight, Check, ChevronDown, Coffee, Store, Scissors, Dumbbell, BriefcaseBusiness, X } from 'lucide-react'
import type { BusinessType, Template } from './types'
import { usd } from './ui'
import './decision-design.css'

const types = {
  cafe: {name:'Café', icon:Coffee, color:'#f4bd82', desc:'Food, drinks & hospitality'},
  retail_shop: {name:'Retail shop', icon:Store, color:'#9ec7ff', desc:'Products & inventory'},
  salon_service: {name:'Salon / service', icon:Scissors, color:'#e6a6e7', desc:'Appointments & bookings'},
  fitness_studio: {name:'Fitness studio', icon:Dumbbell, color:'#87e2be', desc:'Classes & visits'},
  other: {name:'Other business', icon:BriefcaseBusiness, color:'#b4b8d0', desc:'Keep your own numbers'}
} satisfies Record<BusinessType,{name:string;icon:typeof Coffee;color:string;desc:string}>
export default function BusinessPicker({value,templates,onChange,allowOther=false,compact=false}:{value:BusinessType;templates:Template[];onChange:(v:BusinessType)=>void;allowOther?:boolean;compact?:boolean}) {
  const dialog=useRef<HTMLDialogElement>(null)
  const trigger=useRef<HTMLButtonElement>(null)
  const label=useId()
  const current=types[value] ?? types.other
  const Icon=current.icon
  const choices=templates.map(t=>({type:t.business_type,template:t as Template|undefined})).filter(o=>o.type!=='other')
  if(allowOther)choices.push({type:'other',template:undefined})
  function choose(t:BusinessType){onChange(t);dialog.current?.close()}
  return <>
    <button ref={trigger} type="button" className={'business-trigger'+(compact?' compact':'')} aria-label={(compact?'Business category: ':'Example business: ')+current.name} aria-haspopup="dialog" onClick={()=>dialog.current?.showModal()}>
      <Icon size={17} color={current.color} className="business-trigger-icon" aria-hidden/><span>{current.name}</span><ChevronDown size={15} aria-hidden/>
    </button>
    <dialog ref={dialog} className="business-gallery" aria-labelledby={label} onClose={()=>trigger.current?.focus()} onClick={e=>{if(e.target===e.currentTarget){const r=e.currentTarget.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)e.currentTarget.close()}}}>
      <div className="gallery-heading"><div><h2 id={label}>{compact?'Choose a category':'Choose an example'}</h2><p>{compact?'Only the category changes. Your numbers stay the same.':'Explore a different business model.'}</p></div><button type="button" autoFocus aria-label="Close business selector" onClick={()=>dialog.current?.close()}><X size={21}/></button></div>
      <div className="gallery-grid">
        {choices.map(({type,template})=>{const config=types[type];const Mark=config.icon;return <button type="button" key={type} className="gallery-option" style={{'--business-color':config.color} as React.CSSProperties} data-business={type} aria-pressed={value===type} onClick={()=>choose(type)}>
          <div className="gallery-art"><div className="gallery-orbit"/><Mark size={42} strokeWidth={1.45} aria-hidden/>{value===type&&<Check className="gallery-selected" size={17}/>}</div>
          <strong>{config.name}</strong><span>{config.desc}</span>
          <small>{compact?"Keep current inputs":template? usd(template.inputs.avg_price)+' / '+template.unit:'Use existing inputs'}<ArrowRight size={15} aria-hidden/></small>
        </button>})}
      </div>
    </dialog>
  </>
}
