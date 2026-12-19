import {useLayoutEffect,useRef} from 'react'
import './flight.css'

const clamp=(x:number)=>Math.max(0,Math.min(1,x))
const smooth=(t:number)=>clamp(t)**2*(3-2*clamp(t))
// Integrate a continuous speed profile. The craft coasts at the bank before ignition.
const beats=[[0,0,.06],[.25,.24,1.18],[.51,.57,1.1],[.68,.716,.49],[.79,.81,1.35],[.9,1,1.86]]
function distance(t:number){
  for(let i=1;i<beats.length;i++){
    const [a,x,m]=beats[i-1], [b,y,n]=beats[i]
    if(t>b)continue
    const u=clamp((t-a)/(b-a))
    return x+(y-x)*smooth(u)+(b-a)*u*(1-u)*(m*(1-u)-n*u)
  }
  return 1
}
const duration=6740
const wingspan=(w:number,x:number)=>w<550?1-.45*smooth((x/w-.76)/.19):1
// Fireworks use stable angles, ballistic fall and soft trailing ends. One pass only.
function blossom(group:SVGGElement,age:number,radius:number){
  if(age<0||age>1){group.style.display='none';return}
  group.style.display=''
  group.style.opacity=String(smooth(age*9)*(1-smooth((age-.35)/.65)))
  const turn=2*Math.PI/32
  let paths=['','','']
  for(let j=0;j<32;j++){
    const angle=j*turn+.12*Math.sin(5*j),speed=radius*(.42+.58*((j*23)%31)/31)
    const point=(t:number)=>{
      const r=speed*(1-Math.exp(-4.8*t))
      return (Math.cos(angle)*r).toFixed(1)+' '+(Math.sin(angle)*r+radius*.34*t*t).toFixed(1)
    }
    paths[j%3]+='M'+point(Math.max(0,age-.072))+'L'+point(age)
  }
  paths.forEach((path,j)=>group.children[j].setAttribute('d',path))
  group.lastElementChild!.setAttribute('r',String(radius*.6*smooth(age*1.9)))
  group.lastElementChild!.setAttribute('opacity',String(.65*(1-smooth(age*2.25))))
}

export default function Flight({onComplete}:{onComplete:()=>void}){
  const ref=useRef<SVGSVGElement>(null)
  useLayoutEffect(()=>{
    const svg=ref.current!,stage=svg.parentElement!.parentElement!
    const path=svg.querySelector<SVGPathElement>('.route')!
    const streaks=[...svg.querySelectorAll<SVGPathElement>('.wake')]
    const plane=svg.querySelector<SVGGElement>('.craft')!
    const jets=svg.querySelector<SVGGElement>('.plume')!
    const flares=[...svg.querySelectorAll<SVGGElement>('.burst')]
    const intro=stage.querySelector<HTMLElement>('.home-intro')!
    let width=0,length=1,small=false,frame=0,start=-1
    let pops:number[][]=[]
    function size(){
      const w=svg.clientWidth,h=svg.clientHeight,deck=intro.offsetHeight
      if(!w||!h)return
      width=w;small=w<790
      const studio=!!stage.querySelector('.launch-case')
      const y=deck-(small?36:44),bend=studio?12:Math.min(165,w*.15)
      const shoulder=studio?0:w<550?6:Math.min(90,w*.051),climb=w-shoulder
      // Dip and recover along the clear strip below the buttons, then roll into a steep exit.
      const d='M '+(-w*.07)+' '+(y-(small||studio?7:108))+
        ' C '+w*.09+' '+(y-(small||studio?8:17))+' '+w*.16+' '+(y+14)+' '+w*.32+' '+(y+7)+
        ' S '+w*.54+' '+(y-14)+' '+w*.68+' '+(y-3)+
        ' C '+w*.81+' '+(y+7)+' '+(climb-bend*(w<550?.05:.29))+' '+(y+10)+' '+climb+' '+(y-bend*.55)+
        (studio?' C '+(w+34)+' '+(y-8)+' '+(w+55)+' '+(y-42)+' '+(w+95)+' '+(y-64):' C '+(climb+shoulder*.7)+' '+(y-bend*1.9)+' '+(w-(small?5:shoulder*.45))+' '+(y*.49)+' '+(w+38)+' '+(small?76:16))
      for(const el of [path,...streaks])el.setAttribute('d',d)
      length=path.getTotalLength()
      const r=Math.min(96,w*.07)
      pops=w<1300||studio?
        [[w*.15,h-60,Math.min(44,r*1.4),.46],[w*.83,h-54,Math.min(42,r*1.25),.69],[w*.875,studio?h-61:111,Math.min(36,r),.806]]:
        [[w*.112,y-115,Math.min(r,w*.058),.405],[w*.84,111,Math.min(r,68),.704],[w*.93,166,Math.min(71,r),.793]]
      flares.forEach((el,i)=>el.setAttribute('transform','translate('+pops[i][0]+' '+pops[i][1]+')'))
    }
    function draw(now:number){
      if(start<0)start=now
      const t=clamp((now-start-270)/duration)
      if(t>=1){onComplete();return}
      frame=requestAnimationFrame(draw)
      if(!width||document.hidden)return
      // On portrait layouts the climb occupies more arc length. Reserve time for the pass.
      const d=distance(t),ratio=Math.min(1,width*1.25/length)
      const location=length*(ratio*d+(1-ratio)*d**6)
      const p=path.getPointAtLength(location),q=path.getPointAtLength(Math.min(length,location+1))
      const angle=Math.atan2(q.y-p.y,q.x-p.x)*180/Math.PI
      const lift=smooth((t-.64)/.16)
      const bank=Math.exp(-(((t-.676)/.063)**2))
      const extent=wingspan(width,p.x)*Math.min(1.24,Math.max(.72,width/1250))*(.64+.42*smooth(t*2.1)-.52*lift)
      plane.setAttribute('transform','translate('+p.x+' '+p.y+') rotate('+angle+') scale('+extent+' '+extent*(1-bank*.59)+')')
      plane.style.opacity=String(smooth(t/.12)*(1-smooth((t-.85)/.045)))
      jets.setAttribute('transform','translate(-19 0) scale('+(1+lift*.8-bank*.5+.075*Math.sin(t*127))+' 1)')
      // Soft violet wake tapers into three narrow bands, echoing the Drift mark.
      streaks.forEach((stroke,j)=>{
        const span=Math.min(width*.32,326)*[1,.67,.39,.16][j]
        const end=Math.max(0,location-extent*16)
        stroke.setAttribute('stroke-dasharray',Math.min(span,end)+' '+(length+2))
        stroke.setAttribute('stroke-dashoffset',String(-Math.max(0,end-span)))
        stroke.style.opacity=String([.23,.38,.65,1][j]*smooth(t*9)*(1-smooth((t-.85)/.1)))
      })
      flares.forEach((el,i)=>blossom(el,(t-pops[i][3])/.205,pops[i][2]))
    }
    const ro=new ResizeObserver(size)
    ro.observe(intro);ro.observe(svg);size()
    frame=requestAnimationFrame(draw)
    return ()=>{ro.disconnect();cancelAnimationFrame(frame)}
  },[onComplete])
  return <div className="dv-flight-overlay mission" aria-hidden="true">
    <svg ref={ref} width="100%" height="100%">
      <defs>
        <linearGradient id="foil" x2="0" y2="1"><stop stopColor="#fff"/><stop offset=".54" stopColor="#d9e6ff"/><stop offset="1" stopColor="#7384d4"/></linearGradient>
        <linearGradient id="thrust"><stop stopColor="#9879ff" stopOpacity="0"/><stop offset=".54" stopColor="#85bdff"/><stop offset="1" stopColor="#fff"/></linearGradient>
      </defs>
      <path className="route" fill="none"/>
      <g fill="none" strokeLinecap="round">
        {[1,1.6,2,2.8].map((v,j)=><path key={j} className={'wake wake'+j} strokeWidth={v}/>)}
        {[0,1,2].map(i=><g key={i} className="burst" style={{display:'none'}}>
          <path stroke="var(--spark)" strokeWidth="2.3"/><path stroke="var(--gold)" strokeWidth="1.9"/><path stroke="var(--ice)" strokeWidth="1.65"/><circle stroke="var(--spark)" strokeWidth=".85"/>
        </g>)}
      </g>
      <g className="craft" opacity="0">
        <g className="plume"><path d="M0 -4 Q-16 -4 -54 0 Q-16 4 0 4" fill="url(#thrust)"/><path d="M0 -2 L-22 0 0 2" fill="#fff"/></g>
        <path d="M-24 -16 L29 0 -24 16 -15 3 -19 0 -15 -3Z" fill="url(#foil)" stroke="#8492ca" strokeWidth=".75"/>
        <path d="M-24 -16 L29 0 -15 -3Z" fill="#fff"/>
        <path d="M-24 16 L29 0 -15 3Z" fill="#acbbf7"/>
        <path d="M-19 0 L29 0 -15 3Z" fill="#4e52ab"/>
        <path d="M-19 0 L29 0 -15 -3Z" fill="#8597e6"/>
        <path d="M-18 -12 L-5 -7 M-19 12 L-5 7" stroke="#674bd2" strokeWidth="1.8"/>
      </g>
    </svg>
  </div>
}
