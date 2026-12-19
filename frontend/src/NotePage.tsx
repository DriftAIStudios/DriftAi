import { Mic, Printer, Sparkles, Square, Trash2 } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CopyButton } from './BotBoardDock.tsx'
import { NOTE_TEMPLATES, SECTIONS, asText, enhance, linesOf, titleOf, type Line, type Note, type TemplateId } from './notes.ts'
import type { Inputs } from './types.ts'
import { usd } from './ui.tsx'

interface Speech {
  continuous: boolean
  lang: string
  onresult: (e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void
  onend: () => void
  onerror: (e: { error: string }) => void
  start: () => void
  stop: () => void
}
const Recognizer = (() => {
  const w = window as unknown as Record<string, (new () => Speech) | undefined>
  return w.SpeechRecognition ?? w.webkitSpeechRecognition
})()

/** Adds each finished sentence to the note as its own line. */
function Dictate({ onText }: { onText: (text: string) => void }) {
  const [on, setOn] = useState(false)
  const [problem, setProblem] = useState('')
  const speech = useRef<Speech | null>(null), add = useRef(onText)
  add.current = onText
  useEffect(() => () => { if (speech.current) { speech.current.onend = () => {}; speech.current.stop() } }, [])
  const policy = (document as Document & {featurePolicy?:{allowsFeature:(name:string)=>boolean}}).featurePolicy
  if (import.meta.env.VITE_ENABLE_NOTE_DICTATION!=='true' || !Recognizer || policy?.allowsFeature('microphone')===false) return null
  function start() {
    const r = new Recognizer!()
    r.continuous = true
    r.lang = navigator.language
    r.onresult = e => { for (let n = e.resultIndex; n < e.results.length; n++) if (e.results[n].isFinal) add.current(e.results[n][0].transcript.trim()) }
    r.onend = () => { speech.current = null; setOn(false) }
    r.onerror = e => setProblem(e.error === 'not-allowed' ? 'Your browser blocked the microphone.' : e.error === 'no-speech' ? 'I did not hear anything.' : 'Dictation stopped. Try again.')
    setProblem('')
    speech.current = r
    try { r.start(); setOn(true) }
    catch { speech.current = null; setProblem('Dictation is unavailable. You can still type this note.') }
  }
  return (
    <>
      <button type="button" aria-pressed={on} onClick={() => (on ? speech.current?.stop() : start())} className="flex h-9 items-center gap-1.5 rounded-full border border-line px-3 text-[13px] text-soft hover:bg-raised hover:text-ink pointer-coarse:h-11">
        {on ? <><Square size={12} aria-hidden className="recording fill-bad text-bad" /> Stop</> : <><Mic size={14} aria-hidden /> Dictate</>}
      </button>
      {(on || problem) && <p role="status" className="basis-full text-xs text-faint">{on ? 'Listening. Your browser turns speech into text, and may send the audio to its maker to do that.' : problem}</p>}
    </>
  )
}

interface Props {
  note: Note
  inputs: Inputs
  onChange: (change: Partial<Note>) => void
  onEnhance: () => void
  onDelete: () => void
  onTry: (change: Partial<Inputs>) => void
  onLoadNumbers: (inputs: Inputs) => void
}

export default function NotePage({ note, inputs, onChange, onEnhance, onDelete, onTry, onLoadNumbers }: Props) {
  const [view, setView] = useState<'mine' | 'enhanced'>(note.enhanced ? 'enhanced' : 'mine')
  const area = useRef<HTMLTextAreaElement>(null), shown = note.enhanced ? view : 'mine'
  const result = useMemo(() => note.enhanced && enhance(note.enhanced.body, note.template, note.enhanced.inputs), [note.enhanced, note.template])
  const stale = note.enhanced && note.enhanced.body !== note.body
  const then = note.enhanced?.inputs, moved = then && JSON.stringify(then) !== JSON.stringify(inputs)
  useLayoutEffect(() => {
    if (!area.current) return
    area.current.style.height = 'auto'
    area.current.style.height = `${area.current.scrollHeight}px`
  }, [note.body, note.template, shown])
  useEffect(() => { if (!note.body && !note.title) area.current?.focus() }, [])

  const run = () => { onEnhance(); setView('enhanced') }
  const tryButton = (change: Partial<Inputs>, label = 'Try it') => Object.entries(change).every(([k, v]) => inputs[k as keyof Inputs] === v)
    ? <span className="no-print mt-1.5 block text-[13px] text-faint">In your plan</span>
    : <button type="button" onClick={() => onTry(change)} className="no-print mt-1.5 flex min-h-8 items-center rounded-full border border-rail px-3 text-[13px] text-ink hover:bg-raised pointer-coarse:min-h-11">{label}</button>
  const added = (l: Line) => l.added && <div className="mt-0.5 leading-relaxed text-soft">{l.from && <span className="font-medium">{l.from}: </span>}{l.added}{l.change && tryButton(l.change)}</div>

  return (
    <article className="note-page mx-auto w-full max-w-[720px] px-1 pb-10 pt-4 sm:pt-8">
      <input aria-label="Note title" value={note.title} maxLength={120} placeholder={titleOf(note)} onChange={e => onChange({ title: e.target.value })}
        className="w-full bg-transparent text-[28px] font-medium tracking-tight outline-none placeholder:text-faint" />
      <p className="mt-1 text-[13px] text-faint">{new Date(note.created).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}</p>

      <div className="no-print mt-4 flex flex-wrap items-center gap-2">
        {note.enhanced && (
          <div role="group" aria-label="Version" className="flex rounded-full bg-raised p-0.5">
            {(['mine', 'enhanced'] as const).map(v => <button key={v} type="button" aria-pressed={shown === v} onClick={() => setView(v)} className={`h-8 rounded-full px-3 text-[13px] pointer-coarse:h-10 ${shown === v ? 'bg-panel text-ink shadow-sm' : 'text-soft hover:text-ink'}`}>{v === 'mine' ? 'My notes' : 'Enhanced'}</button>)}
          </div>
        )}
        <label className="relative flex h-9 items-center rounded-full border border-line text-[13px] text-soft focus-within:border-rail hover:bg-raised pointer-coarse:h-11">
          <span className="sr-only">Template</span>
          <select value={note.template} onChange={e => onChange({ template: e.target.value as TemplateId })} className="h-full cursor-pointer rounded-full bg-transparent pl-3 pr-2 outline-none [&>option]:bg-panel [&>option]:text-ink">
            {Object.entries(NOTE_TEMPLATES).map(([id, t]) => <option key={id} value={id}>{t.name}</option>)}
          </select>
        </label>
        {shown === 'mine' && <Dictate onText={t => t && onChange({ body: `${note.body}${note.body && !note.body.endsWith('\n') ? '\n' : ''}${t}\n` })} />}
        <span className="ml-auto flex gap-1">
          {shown === 'enhanced' && <button type="button" onClick={() => window.print()} aria-label="Print this note" title="Print" className="grid size-9 place-items-center rounded-full text-soft hover:bg-raised hover:text-ink pointer-coarse:size-11"><Printer size={16} /></button>}
          {note.body.trim() && <CopyButton text={asText(shown === 'mine' ? { ...note, enhanced: null } : note)} />}
          <button type="button" onClick={onDelete} aria-label="Delete this note" title="Delete" className="grid size-9 place-items-center rounded-full text-soft hover:bg-raised hover:text-ink pointer-coarse:size-11"><Trash2 size={16} /></button>
        </span>
      </div>

      {shown === 'mine' ? (
        <>
          <textarea ref={area} aria-label="Your notes" value={note.body} maxLength={20_000} placeholder={NOTE_TEMPLATES[note.template].hint} onChange={e => onChange({ body: e.target.value })}
            className="mt-6 min-h-[220px] w-full resize-none bg-transparent text-base leading-[1.75] outline-none placeholder:text-faint" />
          <button type="button" disabled={!linesOf(note.body).length} onClick={run} className="flex h-11 items-center gap-2 rounded-full bg-cta px-5 font-medium text-cta-ink hover:opacity-90 disabled:opacity-35">
            <Sparkles size={16} aria-hidden /> {note.enhanced ? 'Enhance again' : 'Enhance notes'}
          </button>
        </>
      ) : result && (
        <div className="mt-6 space-y-7 text-base">
          {(stale || moved) && (
            <p className="no-print flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[20px] bg-raised px-4 py-3 text-[13px] text-soft">
              {stale ? 'You changed your notes since this was made.' : `Made when your price was ${usd(then!.avg_price)}. Your numbers have changed since.`}
              <button type="button" onClick={run} className="min-h-8 font-medium text-ink underline underline-offset-4">Enhance again</button>
              {moved && <button type="button" onClick={() => onLoadNumbers(then!)} className="min-h-8 font-medium text-ink underline underline-offset-4">Go back to those numbers</button>}
            </p>
          )}
          <div className="text-lg leading-relaxed text-soft">{result.summary}{result.together && tryButton(result.together, 'Try all')}</div>
          {SECTIONS.filter(([k]) => result[k].length).map(([k, name]) => (
            <section key={k}>
              <h2 className="mb-2.5 text-lg font-medium">{name}</h2>
              <ul className="space-y-3.5">
                {result[k].map((l, n) => k === 'todos' ? (
                  <li key={n}>
                    <label className="flex cursor-pointer items-start gap-3">
                      <input type="checkbox" checked={note.done.includes(l.text)} onChange={e => onChange({ done: e.target.checked ? [...note.done, l.text] : note.done.filter(t => t !== l.text) })} className="mt-1 size-[18px] shrink-0 accent-ink" />
                      <span className={`break-words ${note.done.includes(l.text) ? 'text-faint line-through' : ''}`}>{l.text}</span>
                    </label>
                    {l.added && <div className="pl-[30px]">{added(l)}</div>}
                  </li>
                ) : <li key={n} className="break-words"><p>{l.text}</p>{added(l)}</li>)}
              </ul>
            </section>
          ))}
          {result.facts.length > 0 && (
            <section>
              <h2 className="mb-2.5 text-lg font-medium">Numbers to know</h2>
              <ul className="space-y-2 text-soft">{result.facts.map(f => <li key={f}>{f}</li>)}</ul>
            </section>
          )}
          <p className="text-xs text-faint">Your words are in the stronger color. The gray lines are Drift's, worked out from your numbers. Estimates, not a forecast.</p>
        </div>
      )}
    </article>
  )
}
