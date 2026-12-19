import { AudioLines, Check, Mic, MicOff, ShieldCheck, Square, X } from 'lucide-react'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import './voice.css'

type Phase = 'permission' | 'recording' | 'review' | 'denied' | 'silence'
const heading: Record<Phase, string> = {
  permission: 'Try a voice question',
  recording: 'Simulated recording',
  review: 'Review your question',
  denied: 'Permission denied in demo',
  silence: 'No speech detected in demo',
}
const sample = 'How could I improve customer retention without changing prices?'

interface VoiceProps {
  before: string
  limit: number
  onOpen: () => void
  onInsert: (draft: string) => void
  onType: () => void
}

/** Rehearsal only. No audio API, service, storage, or permission request. */
export default function VoiceDraft({ before, limit, onOpen, onInsert, onType }: VoiceProps) {
  const trigger = useRef<HTMLButtonElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const id = useId()
  const [phase, setPhase] = useState<Phase | null>(null)
  const [transcript, setTranscript] = useState('')
  const [elapsed, setElapsed] = useState(0)
  const typed = before.trimEnd()
  const addition = transcript.trim().replace(/[\r\n]+/g, ' ')
  const message = typed ? typed + ' ' + addition : addition

  useLayoutEffect(() => {
    if (!phase || !dialog.current) return
    if (!dialog.current.open) dialog.current.showModal()
    title.current?.focus()
    if (phase !== 'recording') return
    const start = Date.now()
    const timer = window.setInterval(() => {
      const seconds = Math.floor((Date.now() - start) / 1000)
      if (seconds >= 30) setPhase('review')
      else setElapsed(seconds)
    }, 1000)
    return () => window.clearInterval(timer)
  }, [phase])

  function close(type = false) {
    dialog.current?.close()
    setPhase(null)
    setTranscript('')
    if (type) onType()
    else trigger.current?.focus({preventScroll: true})
  }
  const failure = phase === 'denied' || phase === 'silence'
  return <>
    <button ref={trigger} type="button" aria-label="Voice preview" title="Voice preview · Sample only" aria-haspopup="dialog"
      className="voice-trigger" onClick={() => { onOpen(); setPhase('permission') }}>
      <Mic size={19} aria-hidden/><span>Preview</span>
    </button>
    {phase && createPortal(<dialog ref={dialog} className="voice-dialog" aria-labelledby={id} aria-describedby={id+'-privacy'}
      onCancel={event => {event.preventDefault(); close()}}>
      <header>
        <span><AudioLines size={17} aria-hidden/> Voice preview</span>
        <button type="button" aria-label="Close voice preview" onClick={()=>close()}><X size={19} aria-hidden/></button>
      </header>
      <div className="voice-body">
        <h2 id={id} ref={title} tabIndex={-1}>{heading[phase]}</h2>
        <p id={id+'-privacy'}>This demo uses sample text. The microphone stays off.</p>
        {phase === 'permission' && <section className="voice-permission">
          <ShieldCheck size={26} aria-hidden/>
          <div><strong>Microphone permission</strong>
          <p>Choose a simulated response. You’ll get to edit the question before inserting it.</p></div>
        </section>}
        {phase === 'recording' && <>
          <div className="voice-wave" aria-hidden="true">
            {[2,3,7,5,2,6,8,14,7,4,9,15,19,11,6,17,13,9,3,7,12,7,4,8,5,2,3].map((h,i)=>
              <i key={i} style={{height: h*2.5+'px', animationDelay: (-i*.094)+'s'}}/>)}
          </div>
          <p className="voice-clock">Sample · 0:{String(elapsed).padStart(2, '0')} / 0:30</p>
        </>}
        {phase === 'review' && <>
          <label htmlFor={id+'-text'}>Sample transcript</label>
          <textarea id={id+'-text'} rows={4} spellCheck={false} value={transcript} onChange={event=>setTranscript(event.target.value)}
            aria-invalid={message.length>limit} aria-describedby={id+'-count'} />
          <p className="voice-hint" id={id+'-count'} role={message.length>limit?'alert':undefined}>
            {message.length>limit ? 'Shorten the combined message by '+(message.length-limit)+' characters.' :
              typed ? 'Adds to your existing draft. You decide when to send.' : 'Only Send submits your question to the advisor.'}
          </p>
        </>}
        {failure && <section className="voice-permission">
          <MicOff size={25} aria-hidden/>
          <div><strong>Your draft is unchanged.</strong>
          <p>Try the sample again or return to the keyboard.</p></div>
        </section>}
        <div className="voice-actions">
          {phase === 'permission' && <>
            <button type="button" className="voice-main" onClick={()=>{setElapsed(0); setTranscript(sample); setPhase('recording')}}>Allow in demo</button>
            <button type="button" onClick={()=>setPhase('denied')}>Deny in demo</button>
          </>}
          {phase === 'recording' && <>
            <button type="button" className="voice-main" onClick={()=>setPhase('review')}><Square size={12} fill="currentColor" aria-hidden/> Stop and review</button>
            <button type="button" onClick={()=>setPhase('silence')}>Simulate no speech</button>
          </>}
          {phase === 'review' && <button type="button" className="voice-main" disabled={!addition || message.length>limit}
            onClick={()=>{onInsert(message); close(true)}}><Check size={17} aria-hidden/> Insert draft</button>}
          {failure && <button type="button" className="voice-main" onClick={()=>setPhase('permission')}>Try again</button>}
          {phase === 'review' || phase === 'recording' ?
            <button type="button" className="voice-alt" onClick={()=>close()}>Discard</button> :
            <button type="button" className="voice-alt" onClick={()=>close(true)}>Type instead</button>}
        </div>
      </div>
    </dialog>,document.body)}
  </>
}
