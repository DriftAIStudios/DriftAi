import { useEffect, useState } from 'react'
import type { CloudStatus } from '../cloudProvider.ts'
import { cloudStatus, setCloudOn } from '../shared.ts'
import ModelPanel from './ModelPanel.tsx'
import { useLocalAi } from './useLocalAi.ts'

/** Engine choice for the landing-page website chat: Drift Cloud AI (free plan, best quality,
 *  only after the user turns it on) or the on-device model (private, slower). */
export default function TemplateAiPanel() {
  const ai = useLocalAi()
  const [cloud, setCloud] = useState<CloudStatus | null>(null)
  useEffect(() => {
    let live = true
    void cloudStatus().then(c => live && setCloud(c))
    return () => {
      live = false
    }
  }, [])
  return (
    <div className="drift-ai-panel">
      {cloud?.ready && (
        <div className="drift-ai-cloud">
          <p><strong>Drift Cloud AI</strong>: best quality, free, usually ready in seconds.</p>
          <p className="drift-ai-note">Each message you send in this chat goes to Drift’s free cloud AI ({cloud.modelAlias}{cloud.modelAlias === 'gpt-oss-120b' ? ', run by Groq' : ', run by Cloudflare'}) to write the site. Don’t include private details. There’s a daily free limit; after that the on-device AI can take over.</p>
          <button type="button" className="drift-ai-cloud-on" onClick={() => setCloudOn(cloud.modelAlias)}>Turn on Drift Cloud AI</button>
          <p className="drift-ai-or">Or keep everything on this device:</p>
        </div>
      )}
      <ModelPanel ai={ai} compact={ai.ready} />
      {ai.ready && <p className="drift-ai-ready">On-device AI is on. Describe any business; your words stay on this device.</p>}
    </div>
  )
}
