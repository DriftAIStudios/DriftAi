import { lazy, Suspense, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowUp, Palette, RotateCcw, Square, X } from 'lucide-react'
import { ADVISORS, plainReply } from './advisors'
import BotAvatar, { useTeamLooks } from './BotAvatar'
import type { Bot, BotId } from './types'
import './advisor-chat.css'

const AI_ENABLED = import.meta.env.VITE_DRIFT_INTELLIGENCE_ENABLED === 'true'
const loadBridge = AI_ENABLED ? () => import('./intelligence/advisorBridge') : null
const AiPanel = AI_ENABLED ? lazy(() => import('./intelligence/ui/TemplateAiPanel')) : null

type Line = { from: 'you' | 'advisor'; text: string; note?: string }
/** Conversations stay for as long as this tab is open, one per advisor. */
const threads = new Map<BotId, Line[]>()

/** A private chat with one advisor. */
export default function AdvisorChat({ bot, onClose, onCustomize }: { bot: Bot; onClose: () => void; onCustomize: () => void }) {
  const { nameOf } = useTeamLooks()
  const name = nameOf(bot.bot_id)
  const me = ADVISORS[bot.bot_id]
  const title = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const ctrl = useRef<AbortController | null>(null)
  const [lines, setLines] = useState<Line[]>(() => threads.get(bot.bot_id) ?? [])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [engine, setEngine] = useState<'cloud' | 'local' | null>(null)
  const [choosing, setChoosing] = useState(false)

  useEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => { ctrl.current?.abort(); node.close() }
  }, [])
  useEffect(() => {
    if (!loadBridge) return
    let live = true
    let off = () => {}
    void loadBridge().then(b => {
      if (!live) return
      const sync = () => { setEngine(b.advisorEngine()); if (b.advisorEngine()) setChoosing(false) }
      sync()
      off = b.onAdvisorEngine(sync)
    }).catch(() => undefined)
    return () => { live = false; off() }
  }, [])
  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight }) }, [lines, busy])

  function add(line: Line) {
    const next = [...(threads.get(bot.bot_id) ?? []), line].slice(-40)
    threads.set(bot.bot_id, next)
    setLines(next)
  }
  async function send(raw: string) {
    const message = raw.trim().slice(0, 1500)
    if (!message || busy) return
    setText('')
    add({ from: 'you', text: message })
    if (!engine || !loadBridge) return add({ from: 'advisor', text: plainReply(bot.bot_id, message, nameOf) })
    setBusy(true)
    const run = new AbortController()
    ctrl.current = run
    try {
      const reply = await (await loadBridge()).askAdvisor(bot.bot_id, name, message, run.signal)
      if (run.signal.aborted) return
      const failed = reply.blocks.find(b => b.title === 'AI did not answer')
      for (const b of reply.blocks) if (b !== failed) add({ from: 'advisor', text: b.text, note: b.note })
      if (failed) add({ from: 'advisor', text: plainReply(bot.bot_id, message, nameOf), note: `The AI did not answer, so this is a standard reply. ${failed.text}` })
    } catch {
      if (!run.signal.aborted) add({ from: 'advisor', text: plainReply(bot.bot_id, message, nameOf), note: 'The AI did not answer, so this is a standard reply.' })
    } finally {
      if (ctrl.current === run) ctrl.current = null
      setBusy(false)
    }
  }
  function restart() {
    ctrl.current?.abort()
    threads.delete(bot.bot_id)
    setLines([])
    void loadBridge?.().then(b => b.forgetAdvisor(bot.bot_id))
  }

  return createPortal(
    <dialog ref={dialog} className="advisor-chat" aria-labelledby={title} onClose={e => { if (!e.currentTarget.open) onClose() }}>
      <header>
        <BotAvatar bot={bot} size={52} state={busy ? 'thinking' : undefined} />
        <div><h2 id={title}>{name}</h2><p>{bot.role}</p></div>
        {lines.length > 0 && <button type="button" aria-label="Start this chat over" title="Start over" onClick={restart}><RotateCcw size={17} /></button>}
        <button type="button" aria-label={`Customize ${name}`} title="Customize" onClick={onCustomize}><Palette size={18} /></button>
        <button type="button" aria-label="Close chat" title="Close" onClick={() => dialog.current?.close()}><X size={20} /></button>
      </header>
      <div className="advisor-log" ref={log} role="log" aria-label={`Conversation with ${name}`} tabIndex={0}>
        {lines.length === 0 && <div className="advisor-hello">
          <BotAvatar bot={bot} size={124} />
          <p>Hi, I’m {name}. I look after {me.covers}.</p>
          <div>{me.ask.map(q => <button key={q} type="button" onClick={() => void send(q)}>{q}</button>)}</div>
        </div>}
        {lines.map((l, n) => <div key={n} className={'advisor-line from-' + l.from}><p>{l.text}</p>{l.note && <small>{l.note}</small>}</div>)}
        {busy && <p className="advisor-wait" role="status">{name} is thinking…</p>}
        {choosing && AiPanel && <Suspense fallback={null}><AiPanel /></Suspense>}
      </div>
      <form onSubmit={e => { e.preventDefault(); void send(text) }}>
        <textarea rows={1} value={text} maxLength={1500} autoFocus aria-label={`Message ${name}`} placeholder={`Message ${name}…`}
          onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(text) } }} />
        {busy ? <button type="button" aria-label="Stop" onClick={() => ctrl.current?.abort()}><Square size={15} /></button> : <button type="submit" aria-label="Send" disabled={!text.trim()}><ArrowUp size={18} /></button>}
      </form>
      <p className="advisor-fine">
        {engine === 'cloud' ? 'Drift Cloud AI. Messages go to the cloud model.' : engine === 'local' ? 'On-device AI. Your words stay on this device.' : 'Standard replies and a calculator, all on this device.'} Not saved.
        {AI_ENABLED && !engine && !choosing && <button type="button" onClick={() => setChoosing(true)}>Turn on free AI</button>}
      </p>
    </dialog>, document.getElementById('root')!)
}
