import {useState} from 'react'
import {useAuth} from './auth'
import {LIMITS} from './fallbackEngine'
import type {Inputs} from './types'
import App from './App'
import PublicTour from './PublicTour'
import DriftLogo from './DriftLogo'

const labels:Record<keyof Inputs,string>={
  avg_price:'Selling price ($)',baseline_price:'Usual price ($)',baseline_daily_demand:'Daily sales before ads at usual price',
  unit_cost:'Cost per sale ($)',price_elasticity:'Price sensitivity',monthly_rent:'Monthly rent ($)',
  hourly_wage:'Hourly wage ($)',shift_hours:'Hours per shift',capacity_per_worker:'Daily sales per worker',
  daily_ad_spend:'Daily advertising ($)',ad_sensitivity:'Ad response'
}
const keys=Object.keys(labels) as (keyof Inputs)[]
export default function WorkspaceEntry({scope}:{scope:string}){
  const {signOut}=useAuth()
  const [website,showWebsite]=useState(false)
  const [justCreated,setJustCreated]=useState(false)
  const [ready,setReady]=useState(()=>{
    try {
      const old=JSON.parse(localStorage.getItem('drift-plans:'+scope)||'null')
      return !!old&&typeof old.name==='string'&&['A','B'].includes(old.active)&&['A','B'].every(k=>keys.every(key=>{
        const v=old.plans?.[k]?.[key], [lo,hi]=LIMITS[key]
        return Number.isFinite(v)&&v>=lo&&v<=hi&&(key!=='capacity_per_worker'||Number.isInteger(v))
      }))
    }catch{return false}
  })
  const [error,setError]=useState(false)
  if(ready)return <App scope={scope} signedIn justCreated={justCreated}/>
  return <>
  {website&&<PublicTour onWorkspace={()=>{showWebsite(false);requestAnimationFrame(()=>document.getElementById("website-chat-entry")?.focus())}}/>}
  <main className="setup" hidden={website}><DriftLogo/>
    <button type="button" id="website-chat-entry" className="talk-return" onClick={()=>{showWebsite(true);requestAnimationFrame(()=>document.getElementById("example")?.focus())}}>Make a website without a business plan →</button>
    <div><section><h1>Start a plan</h1>
      <p>Enter your own figures in USD. Plans stay in this browser. Edits may also be saved as server snapshots.</p></section></div>
    <form onSubmit={e=>{
      e.preventDefault()
      const data=new FormData(e.currentTarget)
      const inputs=Object.fromEntries(keys.map(k=>[k,Number(data.get(k))]))
      try {
        localStorage.setItem('drift-plans:'+scope,JSON.stringify({name:String(data.get('name')).trim()||'My business',type:'other',plans:{A:inputs,B:inputs},comparing:false,active:'A'}))
        setJustCreated(true)
        setReady(true)
      }catch{setError(true)}
    }}>
      {['Pricing and sales','Staffing and rent','Advertising'].map((heading,index)=>
        <section key={heading} className="setup-block" aria-labelledby={'setup-'+index}>
        <h2 id={'setup-'+index}><span>{index+1}</span>{heading}</h2>
        {index===0 && <label>Business name<input name="name" required maxLength={80}/></label>}
      {[keys.slice(0,5),keys.slice(5,9),keys.slice(9)][index].map(k=><label key={k}>{labels[k]}<input type="number" inputMode="decimal" name={k} required min={LIMITS[k][0]} max={LIMITS[k][1]} step={k==='capacity_per_worker'?1:0.01}/></label>)}
        {index===0 && <p>Price sensitivity estimates the percentage of sales lost for a 1% price rise.</p>}
        {index===2 && <p>At the usual price, extra sales equal ad response times the square root of daily spend, up to the model cap. Enter zero to exclude ad lift.</p>}
      </section>)}
      {error&&<p role="alert">Storage unavailable. Enable browser storage before creating your plan.</p>}
      <button className="workspace-primary">Create plan</button><button type="button" onClick={signOut}>Sign out</button>
    </form>
  </main></>
}
