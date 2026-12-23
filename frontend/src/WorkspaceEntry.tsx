import {useEffect,useState} from 'react'
import {LIMITS} from './fallbackEngine'
import type {BotId,Inputs} from './types'
import App from './App'
import PublicTour from './PublicTour'
import SetupFlow from './SetupFlow'

/** After sign-in: the workspace when there is a plan, or the step-by-step setup that makes one. */
const keys=Object.keys(LIMITS) as (keyof Inputs)[]
export default function WorkspaceEntry({scope}:{scope:string}){
  const [website,showWebsite]=useState(false)
  const [first,setFirst]=useState<BotId|null>(null)
  const [ready,setReady]=useState(()=>{
    try {
      const old=JSON.parse(localStorage.getItem('drift-plans:'+scope)||'null')
      return !!old&&typeof old.name==='string'&&['A','B'].includes(old.active)&&['A','B'].every(k=>keys.every(key=>{
        const v=old.plans?.[k]?.[key], [lo,hi]=LIMITS[key]
        return Number.isFinite(v)&&v>=lo&&v<=hi&&(key!=='capacity_per_worker'||Number.isInteger(v))
      }))
    }catch{return false}
  })
  // Sign-in lives at /signin. Once inside, the address is the workspace, so a reload or sign-out starts from home.
  useEffect(()=>{if(location.pathname==='/signin')history.replaceState(null,'','/')},[])
  if(ready)return <App scope={scope} signedIn justCreated={first!==null} firstAdvisor={first??undefined}/>
  if(website)return <PublicTour onWorkspace={()=>showWebsite(false)}/>
  return <SetupFlow scope={scope} openWebsite={()=>{showWebsite(true);requestAnimationFrame(()=>document.getElementById('example')?.focus())}} finish={advisor=>{setFirst(advisor);setReady(true)}}/>
}
