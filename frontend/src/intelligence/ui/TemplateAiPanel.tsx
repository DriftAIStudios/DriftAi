import ModelPanel from './ModelPanel.tsx'
import { useLocalAi } from './useLocalAi.ts'

/** The model consent/status card, embedded in the landing-page website chat. */
export default function TemplateAiPanel() {
  const ai = useLocalAi()
  return (
    <div className="drift-ai-panel">
      <ModelPanel ai={ai} compact={ai.ready} />
      {ai.ready && <p className="drift-ai-ready">On-device AI is on. Describe any business; your words stay on this device.</p>}
    </div>
  )
}
