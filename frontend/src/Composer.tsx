import { ArrowUp, Plus } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { RECIPES, type RecipeId } from './notes.ts'

interface Props { placeholder: string; busy: boolean; onAsk: (text: string) => void; onRecipe: (id: RecipeId) => void }

/** The one question box, used for the bots and for the owner's notes. */
export default function Composer({ placeholder, busy, onAsk, onRecipe }: Props) {
  const [text, setText] = useState('')
  const [menu, setMenu] = useState(false)
  const box = useRef<HTMLFormElement>(null), plus = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!menu) return
    const onDown = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setMenu(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setMenu(false); plus.current?.focus() } }
    addEventListener('pointerdown', onDown)
    addEventListener('keydown', onKey)
    return () => { removeEventListener('pointerdown', onDown); removeEventListener('keydown', onKey) }
  }, [menu])
  const can = text.trim() !== '' && text !== '/' && !busy
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!can) return
    onAsk(text.trim())
    setText('')
  }
  return (
    <form ref={box} onSubmit={submit} className="relative mx-auto flex h-[58px] w-full max-w-[720px] items-center gap-2 rounded-[29px] border border-line bg-panel px-3 shadow-[0_6px_24px_rgb(0_0_0/0.14)] focus-within:border-rail">
      {menu && (
        <div role="menu" aria-label="Recipes for your notes" className="pop absolute bottom-[66px] left-0 w-[min(340px,100%)] rounded-3xl border border-line bg-panel p-2 shadow-[0_12px_36px_rgb(0_0_0/0.25)]">
          <p className="px-3 pb-1 pt-1.5 text-xs text-faint">Recipes for your notes</p>
          {RECIPES.map((r, n) => (
            <button key={r.id} role="menuitem" type="button" autoFocus={n === 0} onClick={() => { setMenu(false); setText(''); onRecipe(r.id) }}
              onKeyDown={e => {
                const to = e.key === 'ArrowDown' ? e.currentTarget.nextElementSibling : e.key === 'ArrowUp' ? e.currentTarget.previousElementSibling : null
                if (to instanceof HTMLButtonElement) { e.preventDefault(); to.focus() }
              }}
              className="block min-h-12 w-full rounded-2xl px-3 py-1.5 text-left hover:bg-raised focus-visible:bg-raised focus-visible:outline-none">
              <span className="block font-medium">{r.name}</span><span className="block text-xs text-soft">{r.about}</span>
            </button>
          ))}
        </div>
      )}
      <button ref={plus} type="button" aria-haspopup="menu" aria-expanded={menu} aria-label="Recipes" title="Recipes" onClick={() => setMenu(!menu)} className="grid size-9 shrink-0 place-items-center rounded-full bg-raised hover:opacity-80"><Plus size={18} className={`transition-transform ${menu ? 'rotate-45' : ''}`} /></button>
      <input aria-label="Your question" value={text} maxLength={1000} placeholder={placeholder} onChange={e => { setText(e.target.value); if (e.target.value === '/') setMenu(true) }}
        className="h-full min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint" />
      <button type="submit" disabled={!can} aria-label="Send" className="grid size-9 shrink-0 place-items-center rounded-full bg-cta text-cta-ink transition-opacity disabled:opacity-25"><ArrowUp size={18} /></button>
    </form>
  )
}
