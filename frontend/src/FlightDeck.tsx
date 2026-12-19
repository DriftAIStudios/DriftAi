import { useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowRight, Check, CircleStop, FileText, Mail, Orbit, RotateCcw, ShieldCheck, X } from 'lucide-react'
import './flight-deck.css'

// Deliberately independent of the advisor, data and tool APIs. Every field is fictional.
type Phase = 'scope' | 'inspect' | 'review' | 'accepted' | 'declined' | 'stopped'
const headings: Record<Phase, string> = {
  scope: 'Draft a supplier follow-up',
  inspect: 'Check the sample order',
  review: 'Review the draft',
  accepted: 'Draft accepted in this demo',
  declined: 'Draft declined',
  stopped: 'Walkthrough stopped',
}

export default function FlightDeck() {
  const [phase, setPhase] = useState<Phase>('scope')
  const [allowed, setAllowed] = useState(false)
  const [items, setItems] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const id = useId()
  const complete = phase === 'accepted' || phase === 'declined' || phase === 'stopped'
  const step = phase === 'scope' ? 1 : phase === 'inspect' ? 2 : 3
  const body = 'Could you confirm that order 1047' + (items ? ' for 120 ceramic cups' : '') + ' is still due on Friday? Thank you.'
  function change(next: Phase) {
    if (next === 'scope' || next === 'declined' || next === 'stopped') {
      setAllowed(false)
      setItems(false)
    }
    setPhase(next)
    dialog.current?.scrollTo(0, 0)
    heading.current?.focus({ preventScroll: true })
  }
  const close = () => dialog.current?.close()

  return <>
    <button type="button" className="fd-launch" aria-haspopup="dialog" onClick={() => {
      dialog.current?.showModal()
      change('scope')
    }}>
      <Orbit size={17} aria-hidden="true"/> Flight Deck <span>Concept</span>
    </button>
    {createPortal(
      <dialog className="fd-dialog" ref={dialog} aria-labelledby={id} aria-describedby={id+'-limit'}
        onClose={() => change('scope')}>
        <div className="fd-head">
          <div><Orbit size={19} aria-hidden="true"/> Flight Deck <span>Concept</span></div>
          <button type="button" aria-label="Close Flight Deck" onClick={close}><X size={19}/></button>
        </div>
        <div className="fd-inner">
          {!complete && <ol className="fd-route" aria-label="Walkthrough steps">
            {['Scope','Inspect','Review'].map((label,i) =>
              <li key={label} aria-current={step===i+1?'step':undefined} data-past={i+1<step}>
                <b aria-hidden="true">{i+1<step ? <Check size={14}/> : i+1}</b>{label}
              </li>)}
          </ol>}
          <h2 id={id} ref={heading} tabIndex={-1}>{headings[phase]}</h2>
          <p id={id+'-limit'}>Fictional walkthrough only. No computer access, account connections or email delivery.</p>
          {phase === 'scope' && <>
            <div className="fd-panel">
              <h3><ShieldCheck size={18} aria-hidden="true"/> Choose what the draft can use</h3>
              <label>
                <input data-fd="scope" type="checkbox" checked={allowed} onChange={e=>setAllowed(e.target.checked)}/>
                <span>Sample order number and due day <small>Required</small></span>
              </label>
              <label>
                <input data-fd="items" type="checkbox" checked={items} onChange={e=>setItems(e.target.checked)}/>
                <span>Item name and quantity <small>Optional</small></span>
              </label>
            </div>
            <div className="fd-actions">
              <button type="button" onClick={close}>Cancel</button>
              <button data-fd="start" type="button" className="fd-main" disabled={!allowed}
                onClick={()=>change('inspect')}>Start walkthrough <ArrowRight size={16}/></button>
            </div>
          </>}
          {phase === 'inspect' && <>
            <div className="fd-panel">
              <h3><FileText size={18} aria-hidden="true"/> Sample purchase order</h3>
              <dl>
                <div><dt>Order</dt><dd>1047</dd></div>
                <div><dt>Due</dt><dd>Friday</dd></div>
                {items && <div><dt>Items</dt><dd>120 ceramic cups</dd></div>}
              </dl>
              <p>Next, a fixed template will ask the supplier to confirm the delivery day.</p>
            </div>
            <div className="fd-actions">
              <button data-fd="stop" type="button" onClick={()=>change('stopped')}><CircleStop size={16}/> Stop</button>
              <button data-fd="review" type="button" className="fd-main" onClick={()=>change('review')}>Review draft <ArrowRight size={16}/></button>
            </div>
          </>}
          {phase === 'review' && <>
            <div className="fd-panel">
              <h3><Mail size={18} aria-hidden="true"/> Draft · Sample supplier</h3>
              <blockquote>{body}</blockquote>
              <p>Accepting keeps this draft on screen until you close the preview. Nothing is sent or saved.</p>
            </div>
            <div className="fd-actions">
              <button data-fd="decline" type="button" onClick={()=>change('declined')}>Decline</button>
              <button data-fd="accept" type="button" className="fd-main" onClick={()=>change('accepted')}>Accept draft</button>
            </div>
          </>}
          {complete && <>
            <div className="fd-panel">
              {phase === 'accepted' && <blockquote>{body}</blockquote>}
              <p>No email was sent. The walkthrough has ended. Nothing was saved.</p>
            </div>
            <div className="fd-actions">
              <button data-fd="reset" type="button" onClick={()=>change('scope')}><RotateCcw size={16}/> Start over</button>
              <button className="fd-main" type="button" onClick={close}>Close</button>
            </div>
          </>}
        </div>
      </dialog>,document.body)}
  </>
}
