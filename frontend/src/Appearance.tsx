import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Palette, RotateCcw, X } from 'lucide-react'
import type { Bot, BotId } from './types'
import { SHORT_ROLE } from './ui'
import BotAvatar, { Pin, original, ornaments, useTeamLooks } from './BotAvatar'
import type { AvatarSettings, TeamLooks } from './BotAvatar'
import './appearance.css'

const colors = [
  ['Original',null],['Sky',209],['Indigo',242],['Violet',278],['Berry',332],['Coral',12],['Gold',44]
] as const
const pinNames = {none:'None',star:'Star',bow:'Bow',crown:'Crown'}

export function TeamStudio({bots,onClose}:{bots:Bot[];onClose:()=>void}) {
  const {looks,apply,sample}=useTeamLooks()
  const [id,setId]=useState<BotId>(bots[0].bot_id)
  const [edits,setEdits]=useState<TeamLooks>({})
  const [failed,setFailed]=useState(false)
  const title=useId()
  const dialog=useRef<HTMLDialogElement>(null)
  const bot=bots.find(b=>b.bot_id===id) ?? bots[0]
  const current=edits[bot.bot_id] ?? looks[bot.bot_id] ?? original
  const hue=current.hue
  const colorName=colors.find(([,value])=>value===hue)?.[0] ?? (hue+'°')
  const changed=Object.keys(edits).length>0

  useEffect(()=>{
    const node=dialog.current!
    node.showModal()
    return ()=>node.close()
  },[])
  function update(partial:Partial<AvatarSettings>) {
    setEdits({...edits,[bot.bot_id]:{...current,...partial}})
    setFailed(false)
  }
  function save(){
    try { apply(edits); dialog.current?.close() }
    catch { setFailed(true) }
  }

  return createPortal(
    <dialog className="team-studio" ref={dialog} aria-labelledby={title}
      onClose={e=>{if(!e.currentTarget.open)onClose()}}>
      <div className="studio-heading">
        <h2 id={title}>Customize team</h2>
        <button className="studio-close" type="button" aria-label="Close without saving" onClick={()=>dialog.current?.close()}><X size={20}/></button>
      </div>
      <div className="studio-content">
        {bots.length>1 && <div className="studio-roster" role="group" aria-label="Choose a character">
          {bots.map(member=><button key={member.bot_id} type="button" aria-pressed={member.bot_id===bot.bot_id}
            aria-label={'Edit '+SHORT_ROLE[member.bot_id]} onClick={()=>setId(member.bot_id)}>
            <BotAvatar bot={member} size={38} settings={edits[member.bot_id]}/>
            <span>{SHORT_ROLE[member.bot_id]}</span>
          </button>)}
        </div>}
        <div className="studio-split">
          <div className="studio-stage">
            <BotAvatar bot={bot} size={144} settings={current}/>
            <div aria-live="polite">
              <h3>{bot.role}</h3>
              <p>{bot.focus}</p>
            </div>
          </div>
          <div className="studio-controls">
            <fieldset>
              <legend>Color <span>{colorName}</span></legend>
              <div className="studio-palette">
                {colors.map(([name,value])=><button type="button" key={name} aria-label={name} title={name} aria-pressed={hue===value} onClick={()=>update({hue:value})}>
                  <span style={{background:value===null?'conic-gradient(#618bf1,#a07cea,#eb6da1,#ffb965,#618bf1)':'hsl('+value+' 94% 61%)'}}>
                    {hue===value && <Check aria-hidden="true" size={16} strokeWidth={3}/>}
                  </span>
                </button>)}
              </div>
              <input type="range" min="0" max="359" step="1" value={hue??209}
                aria-label="Fine-tune hue" aria-valuetext={hue===null?'Original colors':hue+' degrees'}
                onChange={e=>update({hue:Number(e.target.value)})}/>
            </fieldset>
            <fieldset>
              <legend>Accessory</legend>
              <div className="studio-pins">
                {ornaments.map(pin=><button type="button" key={pin} aria-pressed={pin===current.accessory} onClick={()=>update({accessory:pin})}>
                  <Pin kind={pin}/>{pinNames[pin]}
                </button>)}
              </div>
            </fieldset>
            <button className="studio-reset" type="button" onClick={()=>update(original)}><RotateCcw size={15}/>Reset look</button>
          </div>
        </div>
        <p className="studio-help">{sample?'Preview only. Edits reset when you switch views.':'Saved in this browser for your account.'} Each specialist keeps the same job.</p>
      </div>
      <div className="studio-actions">
        {failed && <p role="alert">Couldn’t save. Allow browser storage and try again.</p>}
        <button type="button" onClick={()=>dialog.current?.close()}>Cancel</button>
        <button type="button" disabled={!changed} onClick={save}>{failed?'Retry changes':'Apply changes'}</button>
      </div>
    </dialog>,document.body)
}

export default function Appearance({bots}:{bots:Bot[]}) {
  const [open,setOpen]=useState(false)
  return <>
    <button type="button" className="appearance-trigger" aria-haspopup="dialog" onClick={()=>setOpen(true)} disabled={!bots.length}>
      <Palette size={17} aria-hidden="true"/> Customize team
    </button>
    {open && bots.length>0 && <TeamStudio bots={bots} onClose={()=>setOpen(false)}/>}
  </>
}
