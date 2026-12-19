import {useLayoutEffect,type RefObject} from 'react'

// Scroll only changes presentation. The normal DOM, text and form controls are always present.
export function useProgress(root: RefObject<HTMLDivElement|null>,still:boolean){
  useLayoutEffect(()=>{
    const page=root.current
    if(!page||still)return
    const sections=Array.from(page.querySelectorAll<HTMLElement>(
      '.home-demo,.readings,.home-advisors,.home-workflow,.home-method,.questions'
    ))
    let frame=0
    const update=()=>{
      frame=0
      const height=window.innerHeight
      const tops=sections.map(section=>section.getBoundingClientRect().top)
      const bottom=window.scrollY+height>=document.documentElement.scrollHeight-2
      sections.forEach((section,i)=>{
        if(!section.clientWidth)return
        const progress=Math.min(1,Math.max(0,(height-tops[i])/(height*.34)))
        const visible=bottom||section.contains(document.activeElement)
        section.style.setProperty('--entry',String(visible?1:progress))
        if(progress>.08||visible)section.classList.add('unfold')
      })
    }
    const schedule=()=>{if(!frame)frame=requestAnimationFrame(update)}
    const resize=new ResizeObserver(schedule)
    sections.forEach(node=>resize.observe(node))
    window.addEventListener('scroll',schedule,{passive:true})
    window.addEventListener('resize',schedule)
    page.addEventListener('focusin',schedule)
    update()
    return ()=>{
      cancelAnimationFrame(frame);resize.disconnect()
      window.removeEventListener('scroll',schedule)
      window.removeEventListener('resize',schedule)
      page.removeEventListener('focusin',schedule)
      sections.forEach(node=>{node.classList.remove('unfold');node.style.removeProperty('--entry')})
    }
  },[root,still])
}
