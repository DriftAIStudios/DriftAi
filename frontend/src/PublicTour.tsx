import { useEffect, useState } from 'react'
import SignIn from './SignIn'
import LandingPage from './LandingPage'
import HowItWorksPage from './HowItWorksPage'
import { BOTS } from './fallbackBots'
import type { AppView } from './types'

// The public route never mounts App, loads a plan or sends scenario data.
export default function PublicTour({onWorkspace}:{onWorkspace?:()=>void}) {
  function route(): AppView {
    if(['#main','#example','#advisors'].includes(location.hash))return 'landing'
    if(onWorkspace)return 'landing'
    if(location.hash==='#questions')return 'questions'
    if(location.hash==='#methodology')return 'how-it-works'
    return document.documentElement.dataset.layout==='signin'||location.pathname==='/signin'?'signin':'landing'
  }
  const [view,setView]=useState<AppView>(route)
  useEffect(()=>{
    const sync=()=>setView(route())
    window.addEventListener('popstate',sync)
    return ()=>window.removeEventListener('popstate',sync)
  },[])
  const [light,setLight] = useState(document.documentElement.dataset.theme==='light')
  function navigate(next:AppView){
    if(next==='simulator'&&onWorkspace)return onWorkspace()
    const hash=next==='questions'?'#questions':next==='how-it-works'?'#methodology':next==='simulator'?'#example':'#main'
    if(!onWorkspace&&next!=='signin'&&location.hash!==hash&&['http:','https:'].includes(location.protocol))history.pushState(null,'',hash)
    setView(next==='simulator'?'landing':next)
    window.scrollTo(0,0)
    if(next==='simulator') requestAnimationFrame(()=>{
      const target=document.getElementById('example')
      document.getElementById('site-request')?.focus({preventScroll:true})
      target?.scrollIntoView()
    })
  }
  function toggle(){
    const theme=light?'dark':'light'
    document.documentElement.dataset.theme=theme
    try{localStorage.setItem('drift-theme',theme)}catch{ /* optional preference */ }
    setLight(!light)
  }
  const reading=view==='how-it-works'||view==='questions'
  if(view==='signin')return <SignIn light={light} toggle={toggle} back={()=>navigate('landing')} demo={()=>navigate('simulator')}/>
  return <><div hidden={reading}><LandingPage bots={BOTS} light={light} onToggleTheme={toggle} onStart={()=>navigate('simulator')} onNavigate={navigate}/></div>
  {reading&&<HowItWorksPage questions={view==='questions'} onBack={()=>navigate('landing')} onNavigate={navigate}/>}</>
}
