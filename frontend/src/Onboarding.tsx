import { useState } from 'react'
import { ArrowRight, X } from 'lucide-react'
import './onboarding.css'
const steps = [
  ['01', 'Set your baseline', 'Use Edit numbers to check your costs and demand assumptions.'],
  ['02', 'Explore a decision', 'Change pricing, staffing or marketing inputs and review the modeled financial impact.'],
  ['03', 'Ask your advisors', 'Choose a specialist in Advisory team or type a question about your plan. Review assumptions before acting.'],
]
export default function Onboarding() {
  const [visible, setVisible] = useState(false)
  const [step, setStep] = useState(0)
  function close() { setVisible(false); try { localStorage.setItem('drift-guide-v1', 'seen') } catch { /* storage unavailable */ } }
  if (!visible) return <div className="drift-guide-reopen"><button type="button" onClick={() => { setStep(0); setVisible(true) }}>Workspace guide</button></div>
  return <section className="drift-guide" aria-label="Workspace guide">
    <div className="drift-guide-top"><span>GET STARTED · {step + 1} / {steps.length}</span><button type="button" aria-label="Dismiss workspace guide" onClick={close}><X size={18}/></button></div>
    <div className="drift-guide-content" aria-live="polite"><span className="drift-guide-number" aria-hidden="true">{steps[step][0]}</span><div><h2>{steps[step][1]}</h2><p>{steps[step][2]}</p></div></div>
    <div className="drift-guide-bottom"><div className="drift-guide-progress" aria-hidden="true">{steps.map((_,i) => <span key={i} data-active={i <= step}/>)}</div><div className="drift-guide-actions">{step > 0 && <button type="button" onClick={() => setStep(step-1)}>Back</button>}<button type="button" className="drift-guide-next" onClick={() => step === steps.length-1 ? close() : setStep(step+1)}>{step === steps.length-1 ? 'Finish' : 'Next'}<ArrowRight size={15}/></button></div></div>
  </section>
}
