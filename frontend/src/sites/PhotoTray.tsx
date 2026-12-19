import {useEffect, useId, useRef, useState} from 'react'
import {ImagePlus} from 'lucide-react'
import type {PhotoView} from './client.ts'
import type {SiteConversation, SiteState} from './conversation.ts'
import {PHOTO_ACCEPT, PHOTO_TARGET, PhotoProblem, prepareJpeg, type PreparedPhoto} from './photo.ts'
import {photoIntro, placeChoices, shapeLabel} from './photoText.ts'

/** A picture's bytes as an address an image element can show. Only ever given JPEG bytes this app made or verified. */
function useObjectUrl(bytes: Uint8Array | ArrayBuffer | null): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!bytes) { setUrl(null); return }
    // The cast keeps this compiling across TypeScript versions, which disagree on whether a Uint8Array may back a Blob.
    const made = URL.createObjectURL(new Blob([bytes as BlobPart], {type: 'image/jpeg'}))
    setUrl(made)
    return () => URL.revokeObjectURL(made)
  }, [bytes])
  return url
}

function Thumb({conversation, photo}: {conversation: SiteConversation, photo: PhotoView}) {
  const [bytes, setBytes] = useState<ArrayBuffer | null>(null)
  useEffect(() => {
    let live = true
    void conversation.photoBytes(photo.photoId).then(found => { if (live) setBytes(found) })
    return () => { live = false }
  }, [conversation, photo.photoId, photo.sha256])
  const url = useObjectUrl(bytes)
  // The description sits right beside the picture, so the picture itself is not announced a second time.
  return url
    ? <img className="sb-ph-thumb" src={url} alt="" width={56} height={56}/>
    : <span className="sb-ph-thumb sb-ph-wait" aria-hidden="true"/>
}

/**
 * The draft's own photos: add one, put it on the page, take it off, remove it.
 * Placing is applied directly by the server. The AI is only ever told the description typed here.
 */
export default function PhotoTray({state, conversation, id, agreed}: {state: SiteState, conversation: SiteConversation, id: string, agreed: boolean}) {
  const field = useId()
  const picker = useRef<HTMLInputElement>(null)
  const words = useRef<HTMLInputElement>(null)
  const [picked, setPicked] = useState<PreparedPhoto | null>(null)
  const [description, setDescription] = useState('')
  const [preparing, setPreparing] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const preview = useObjectUrl(picked?.bytes ?? null)
  const busy = state.phase !== 'idle' || state.photoBusy !== null
  const full = state.photoLimit > 0 && state.photos.length >= state.photoLimit
  const blocked = state.needsConsent && !state.projectId && !agreed // a first photo creates the draft, like a first message
  const note = problem ?? state.photoNote

  useEffect(() => { if (picked) words.current?.focus() }, [picked])

  async function choose(file: File | undefined) {
    if (picker.current) picker.current.value = '' // choosing the same file again still fires a change
    if (!file) return
    setProblem(null)
    conversation.clearPhotoNote()
    setPreparing(true)
    try {
      setPicked(await prepareJpeg(file, {...PHOTO_TARGET, maxBytes: Math.min(PHOTO_TARGET.maxBytes, state.photoBytesLimit)}))
    } catch (e) {
      setPicked(null)
      setProblem(e instanceof PhotoProblem ? e.message : 'That picture could not be prepared. Try a different one.')
    } finally {
      setPreparing(false)
    }
  }

  async function add() {
    if (!picked || busy) return
    setProblem(null)
    if (await conversation.addPhoto(picked.bytes, description)) { setPicked(null); setDescription('') }
  }

  function cancel() {
    setPicked(null)
    setDescription('')
    setProblem(null)
    conversation.clearPhotoNote()
  }

  return <div className="sb-ph" id={id} role="group" aria-label="Photos for this draft">
    <div className="sb-ph-head">
      <strong>Photos</strong>
      {state.photoLimit > 0 && <span>{state.photos.length} of {state.photoLimit}</span>}
    </div>
    <p className="sb-ph-how">{photoIntro(state.mode)}</p>
    {state.photos.length > 0
      ? <ul className="sb-ph-list">
          {state.photos.map(photo => {
            const choices = placeChoices(state.places, photo.photoId)
            return <li key={photo.photoId}>
              <Thumb conversation={conversation} photo={photo}/>
              <div className="sb-ph-text">
                <span className="sb-ph-desc">{photo.description}</span>
                <span className="sb-ph-meta">{shapeLabel(photo.shape)}{photo.onPage && <b> · On the page</b>}</span>
              </div>
              {choices.length > 0 && <select aria-label={`Where to show: ${photo.description}`} value="" disabled={busy} onChange={e => {
                const choice = choices.find(c => c.value === e.currentTarget.value)
                setProblem(null)
                if (choice) void conversation.placePhoto(choice.node, choice.photo)
              }}>
                <option value="">{photo.onPage ? 'Move or take off…' : 'Put on the page…'}</option>
                {choices.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>}
              <button type="button" className="sb-ph-remove" disabled={busy || photo.onPage} aria-label={`Remove photo: ${photo.description}`}
                title={photo.onPage ? 'Take it off the page first' : undefined} onClick={() => { setProblem(null); void conversation.removePhoto(photo.photoId) }}>Remove</button>
            </li>
          })}
        </ul>
      : !picked && <p className="sb-ph-empty">No photos yet. Add one, then put it at the top of the page, beside a section or in a gallery.</p>}
    {state.photos.length > 0 && state.places.length === 0 && <p className="sb-ph-empty">Your first page will open with the first photo. After that you choose where each one goes.</p>}
    {picked
      ? <form className="sb-ph-new" onSubmit={e => { e.preventDefault(); void add() }}>
          {preview && <img className="sb-ph-thumb" src={preview} alt="" width={56} height={56}/>}
          <div className="sb-ph-text">
            <label htmlFor={field}>What does this photo show?</label>
            <input ref={words} id={field} type="text" name="photo-description" autoComplete="off" maxLength={state.photoDescriptionLimit}
              placeholder="A round loaf on a wooden board…" value={description} onChange={e => setDescription(e.currentTarget.value)}/>
          </div>
          <button type="submit" className="sb-ph-add" disabled={busy || !description.trim()}>{state.photoBusy === 'adding' ? 'Adding…' : 'Add photo'}</button>
          <button type="button" className="sb-link" disabled={state.photoBusy === 'adding'} onClick={cancel}>Cancel</button>
        </form>
      : <label className={'sb-ph-pick' + (busy || full || blocked || preparing ? ' is-off' : '')}>
          <input ref={picker} className="sr-only" type="file" accept={PHOTO_ACCEPT} disabled={busy || full || blocked || preparing}
            onChange={e => void choose(e.currentTarget.files?.[0])}/>
          <ImagePlus size={16} aria-hidden="true"/> {preparing ? 'Getting the photo ready…' : 'Choose a photo'}
        </label>}
    <p className={'sb-ph-note' + (note ? ' is-problem' : '')} role="status">
      {note ?? (blocked ? 'Agree to the notice above before adding a photo.' : full ? `This draft has all ${state.photoLimit} photos it can hold. Remove one to add another.` : '')}
    </p>
  </div>
}
