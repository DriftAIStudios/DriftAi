import { useEffect, useState } from 'react'
import type { CloudStatus } from '../cloudProvider.ts'
import { cloudStatus, imageStatus, setCloudOn, setPicturesOn } from '../shared.ts'
import ModelPanel from './ModelPanel.tsx'
import { useLocalAi } from './useLocalAi.ts'

/** Engine choice for the landing-page website chat: Drift Cloud AI (free plan, best quality,
 *  only after the user turns it on) or the on-device model (private, slower). */
export default function TemplateAiPanel() {
  const ai = useLocalAi()
  const [cloud, setCloud] = useState<CloudStatus | null>(null)
  const [pics, setPics] = useState(false)
  useEffect(() => {
    let live = true
    void cloudStatus().then(c => live && setCloud(c))
    void imageStatus().then(i => live && setPics(i.ready))
    return () => {
      live = false
    }
  }, [])
  return (
    <div className="drift-ai-panel">
      {cloud?.ready && (
        <div className="drift-ai-cloud">
          <p><strong>Drift Cloud AI</strong>: best quality, free, usually ready in seconds.</p>
          <p className="drift-ai-note">Each message you send in this chat goes to Drift’s free cloud AI ({cloud.provider === 'groq' ? `${cloud.modelAlias}, run by Groq` : cloud.provider === 'google' ? 'run by Google' : `${cloud.modelAlias}, run by Cloudflare`}) to write the site{cloud.provider === 'groq' && cloud.fallback === 'google' ? ', or to Google’s free AI when Groq is busy' : ''}{pics ? ', and short picture descriptions go to Cloudflare’s free image AI to make real pictures' : ''}.{cloud.provider === 'google' || cloud.fallback === 'google' ? ' Google may use free-tier messages to improve its products.' : ''} Don’t include private details. There’s a daily free limit; after that Drift uses the on-device AI and illustrations.</p>
          <button type="button" className="drift-ai-cloud-on" onClick={() => { setPicturesOn(pics); setCloudOn(cloud.modelAlias) }}>Turn on Drift Cloud AI</button>
          <p className="drift-ai-or">Or keep everything on this device:</p>
        </div>
      )}
      <ModelPanel ai={ai} compact={ai.ready} />
      {!cloud?.ready && pics && (
        <p className="drift-ai-note drift-ai-pics">
          <label><input type="checkbox" onChange={e => setPicturesOn(e.currentTarget.checked)} /> Also make real pictures with Cloudflare’s free image AI (short picture descriptions leave this device)</label>
        </p>
      )}
      {ai.ready && <p className="drift-ai-ready">On-device AI is on. Describe any business; your words stay on this device.</p>}
    </div>
  )
}
