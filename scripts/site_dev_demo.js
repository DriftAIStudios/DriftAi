import {buildView, consentNotice, createSiteConversation, originLabel, stageLabel} from '/demo/conversation.ts'
import {validateMessage} from '/demo/client.ts'
import {PHOTO_ACCEPT, PHOTO_TARGET, PhotoProblem, prepareJpeg} from '/demo/photo.ts'
import {photoIntro, placeChoices, shapeLabel} from '/demo/photoText.ts'

const conv = createSiteConversation()
const $ = id => document.getElementById(id)
let url = '', file = '', shown = null, editing = null
// Photo controls: the same parts, words and styles as frontend/src/sites/PhotoTray.tsx.
let photosOpen = false, picked = null, pickedUrl = '', preparing = false, photoProblem = null
const thumbUrls = new Map()   // photo hash -> object URL of verified bytes

function thumb(s, photo) {
  const known = thumbUrls.get(photo.sha256)
  if (typeof known === 'string') {
    const img = document.createElement('img'); img.className = 'sb-ph-thumb'; img.src = known; img.alt = ''; img.width = 56; img.height = 56
    return img
  }
  if (!known) {
    thumbUrls.set(photo.sha256, conv.photoBytes(photo.photoId).then(bytes => {
      if (bytes) thumbUrls.set(photo.sha256, URL.createObjectURL(new Blob([bytes], {type: 'image/jpeg'})))
      else thumbUrls.delete(photo.sha256)
      render()
    }))
  }
  const wait = document.createElement('span'); wait.className = 'sb-ph-thumb sb-ph-wait'; wait.setAttribute('aria-hidden', 'true')
  return wait
}

function renderPhotos(s) {
  $('ph-toggle').hidden = !s.photosAvailable
  $('ph-toggle').disabled = s.phase === 'signed_out'
  $('ph-toggle').textContent = 'Photos' + (s.photos.length ? ' · ' + s.photos.length : '')
  $('ph-toggle').setAttribute('aria-expanded', String(photosOpen))
  $('photos').hidden = !photosOpen || !s.photosAvailable
  if ($('photos').hidden) return
  const busy = s.phase !== 'idle' || s.photoBusy !== null
  const full = s.photoLimit > 0 && s.photos.length >= s.photoLimit
  const blocked = s.needsConsent && !s.projectId && !$('agree').checked
  $('ph-count').textContent = s.photoLimit > 0 ? s.photos.length + ' of ' + s.photoLimit : ''
  $('ph-how').textContent = photoIntro(s.mode)
  const key = JSON.stringify([s.photos, s.places, busy, [...thumbUrls].map(([k, v]) => [k, typeof v])])
  if ($('ph-list').dataset.key !== key) {   // rebuilt only when something in it changed, so an open menu is not replaced under the pointer
    $('ph-list').dataset.key = key
    $('ph-list').replaceChildren(...s.photos.map(photo => {
      const li = document.createElement('li')
      const text = document.createElement('div'); text.className = 'sb-ph-text'
      const desc = document.createElement('span'); desc.className = 'sb-ph-desc'; desc.textContent = photo.description
      const meta = document.createElement('span'); meta.className = 'sb-ph-meta'; meta.textContent = shapeLabel(photo.shape)
      if (photo.onPage) { const b = document.createElement('b'); b.textContent = ' · On the page'; meta.append(b) }
      text.append(desc, meta)
      li.append(thumb(s, photo), text)
      const choices = placeChoices(s.places, photo.photoId)
      if (choices.length) {
        const sel = document.createElement('select'); sel.setAttribute('aria-label', 'Where to show: ' + photo.description); sel.disabled = busy
        const first = document.createElement('option'); first.value = ''; first.textContent = photo.onPage ? 'Move or take off…' : 'Put on the page…'
        sel.append(first, ...choices.map(c => { const o = document.createElement('option'); o.value = c.value; o.textContent = c.label; return o }))
        sel.onchange = () => { const c = choices.find(x => x.value === sel.value); photoProblem = null; if (c) conv.placePhoto(c.node, c.photo) }
        li.append(sel)
      }
      const rm = document.createElement('button'); rm.type = 'button'; rm.className = 'sb-ph-remove'; rm.textContent = 'Remove'
      rm.disabled = busy || photo.onPage; rm.setAttribute('aria-label', 'Remove photo: ' + photo.description)
      if (photo.onPage) rm.title = 'Take it off the page first'
      rm.onclick = () => { photoProblem = null; conv.removePhoto(photo.photoId) }
      li.append(rm)
      return li
    }))
  }
  $('ph-list').hidden = !s.photos.length
  $('ph-empty').textContent = !s.photos.length ? (picked ? '' : 'No photos yet. Add one, then put it at the top of the page, beside a section or in a gallery.')
    : !s.places.length ? 'Your first page will open with the first photo. After that you choose where each one goes.' : ''
  $('ph-empty').hidden = !$('ph-empty').textContent
  $('ph-new').hidden = !picked
  $('ph-pick').hidden = !!picked
  const off = busy || full || blocked || preparing
  $('ph-pick').classList.toggle('is-off', off); $('ph-file').disabled = off
  $('ph-pick-text').textContent = preparing ? 'Getting the photo ready…' : 'Choose a photo'
  $('ph-words').maxLength = s.photoDescriptionLimit
  $('ph-add').disabled = busy || !$('ph-words').value.trim()
  $('ph-add').textContent = s.photoBusy === 'adding' ? 'Adding…' : 'Add photo'
  const note = photoProblem ?? s.photoNote
  $('ph-note').textContent = note ?? (blocked ? 'Agree to the notice above before adding a photo.' : full ? 'This draft has all ' + s.photoLimit + ' photos it can hold. Remove one to add another.' : '')
  $('ph-note').classList.toggle('is-problem', !!note)
}

function dropPicked() {
  if (pickedUrl) URL.revokeObjectURL(pickedUrl)
  picked = null; pickedUrl = ''; $('ph-words').value = ''
}

function render() {
  const s = conv.getState()
  $('mode').textContent = s.phase === 'unavailable' ? 'Unavailable: ' + s.reasons.join(', ') : s.phase === 'signed_out' ? 'Sign in first' : s.statusLabel
  $('who').textContent = s.projectId ? 'Project ' + s.projectId.slice(0, 10) + '… · revision ' + s.revision : ''
  const feed = $('feed')
  feed.replaceChildren(...s.lines.map(l => {
    const div = document.createElement('div')
    div.className = 'line ' + l.role
    div.textContent = l.text            // text only; nothing from the conversation is parsed as HTML
    if (l.versionId && l.versionId !== s.preview?.versionId) {
      const b = document.createElement('button'); b.textContent = 'View'; b.onclick = () => conv.show(l.versionId); div.append(b)
    }
    if (l.versionId && l.versionId !== s.head && s.phase === 'idle') {
      const b = document.createElement('button'); b.textContent = 'Restore this version'; b.onclick = () => conv.restore(l.versionId); div.append(b)
    }
    return div
  }))
  if (s.phase === 'working') { const p = document.createElement('p'); p.id = 'stage'; p.setAttribute('role', 'status'); p.textContent = stageLabel(s.stage); feed.append(p) }
  if (s.pending && s.phase === 'idle') { const p = document.createElement('p'); p.id = 'stage'; p.textContent = 'Drift asked: ' + s.pending.question + ' Your next message answers it.'; feed.append(p) }
  feed.scrollTop = feed.scrollHeight
  const busy = s.phase === 'working'
  $('send').textContent = busy ? 'Stop' : 'Send'
  const text = $('text').value, problem = text ? validateMessage(text) : null
  $('consent').hidden = !s.needsConsent || s.phase !== 'idle'
  if (s.needsConsent && s.phase === 'idle') $('notice').textContent = consentNotice(s.mode, s.retention)
  $('send').disabled = !busy && (s.phase !== 'idle' || !text.trim() || !!problem || (s.needsConsent && !$('agree').checked))
  $('count').textContent = editing ? 'Exact text for heading “' + editing + '”' : problem && text ? problem : text.length > 600 ? (650 - text.length) + ' left' : ''
  const sel = $('heading')
  sel.hidden = !s.outline.length || busy
  if (sel.options.length !== s.outline.length + 1 || [...sel.options].slice(1).some((o, i) => o.value !== s.outline[i].id || o.textContent !== s.outline[i].heading)) {
    sel.replaceChildren(sel.options[0], ...s.outline.map(o => { const opt = document.createElement('option'); opt.value = o.id; opt.textContent = o.heading; return opt }))
  }
  if (s.preview && s.preview !== shown) {
    shown = s.preview
    if (url) { URL.revokeObjectURL(url); URL.revokeObjectURL(file) }
    // Same verified bytes twice: one typed to display in the sandboxed frame, one typed as a plain file to save.
    url = URL.createObjectURL(new Blob([s.preview.bytes], {type: 'text/html;charset=utf-8'}))
    file = URL.createObjectURL(new Blob([s.preview.bytes], {type: 'application/octet-stream'}))
    $('frame').src = url; $('frame').hidden = false; $('empty').hidden = true; $('bar').hidden = false
    $('frame').classList.remove('sb-fresh'); void $('frame').offsetWidth; $('frame').classList.add('sb-fresh')   // fade the new page in
    $('export').href = file; $('export').download = s.preview.filename
  }
  if (!s.preview && shown) {
    shown = null; URL.revokeObjectURL(url); URL.revokeObjectURL(file); url = file = ''
    $('frame').removeAttribute('src'); $('frame').hidden = true; $('empty').hidden = false; $('bar').hidden = true
  }
  // While a turn runs: a thin strip over the current page until a new page is really being made, then the build screen.
  const build = buildView(busy ? s.stage ?? 'queued' : null, !!s.preview)
  $('preview').setAttribute('aria-busy', String(busy))
  $('thinking').hidden = build.mode !== 'thinking'; $('thinking').textContent = build.title
  $('build').hidden = build.mode !== 'building'
  if (build.mode === 'building') {
    $('build-title').textContent = build.title
    for (const piece of $('build').querySelectorAll('.sb-wire i')) piece.classList.toggle('on', build.at >= Number(piece.dataset.from))
    $('build-steps').replaceChildren(...build.steps.map(step => { const li = document.createElement('li'); li.className = 'is-' + step.state; li.textContent = step.label; return li }))
  }
  if (!s.preview) $('empty').hidden = build.mode === 'building'
  $('delete').hidden = !s.projectId || s.phase !== 'idle'
  renderPhotos(s)
  if (s.preview) {
    $('label').textContent = 'Version ' + s.preview.number + ' · ' + originLabel(s.preview.origin) + (s.preview.versionId !== s.head ? ' · Earlier version' : '') + ' · sha256 ' + s.preview.sha256.slice(0, 12) + '…'
  }
}

conv.subscribe(render)
$('text').addEventListener('input', render)
$('agree').addEventListener('change', e => { conv.agree(e.target.checked); render() })
$('heading').addEventListener('change', e => {
  const o = conv.getState().outline.find(x => x.id === e.target.value)
  if (o) { editing = o.id; $('text').value = o.heading; $('text').focus() }
  render()
})
async function submit() {
  const s = conv.getState()
  if (s.phase === 'working') return conv.stop()
  const text = $('text').value
  const ok = editing ? await conv.edit(editing, 'heading', text) : await conv.send(text)
  if (ok) { if ($('text').value === text) $('text').value = ''; editing = null }
  render()
}
$('send').addEventListener('click', submit)
$('ph-file').accept = PHOTO_ACCEPT
$('ph-toggle').addEventListener('click', () => { photosOpen = !photosOpen; render() })
$('ph-words').addEventListener('input', render)
$('ph-file').addEventListener('change', async e => {
  const chosen = e.target.files?.[0]
  e.target.value = ''
  if (!chosen) return
  photoProblem = null; conv.clearPhotoNote(); preparing = true; render()
  try {
    dropPicked()
    picked = await prepareJpeg(chosen, {...PHOTO_TARGET, maxBytes: Math.min(PHOTO_TARGET.maxBytes, conv.getState().photoBytesLimit)})
    pickedUrl = URL.createObjectURL(new Blob([picked.bytes], {type: 'image/jpeg'}))
    $('ph-preview').src = pickedUrl
  } catch (err) {
    picked = null
    photoProblem = err instanceof PhotoProblem ? err.message : 'That picture could not be prepared. Try a different one.'
  }
  preparing = false; render()
  if (picked) $('ph-words').focus()
})
$('ph-new').addEventListener('submit', async e => {
  e.preventDefault()
  if (!picked) return
  photoProblem = null
  if (await conv.addPhoto(picked.bytes, $('ph-words').value)) dropPicked()
  render()
})
$('ph-cancel').addEventListener('click', () => { dropPicked(); photoProblem = null; conv.clearPhotoNote(); render() })
$('delete').addEventListener('click', async () => {
  if ($('delete').textContent !== 'Really delete?') { $('delete').textContent = 'Really delete?'; return }
  $('delete').textContent = 'Delete this draft'
  await conv.remove()
})
$('text').addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit() }
  if (e.key === 'Escape' && editing) { editing = null; $('text').value = ''; render() }
})
render()
conv.start()
