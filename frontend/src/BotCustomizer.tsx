import { TeamStudio } from './Appearance'
import type { Bot } from './types'

// Legacy single-specialist entry. Use the same appearance-only controls as the team editor.
export default function BotCustomizer({bot,onClose}:{bot:Bot;onClose:()=>void}) {
  return <TeamStudio bots={[bot]} onClose={onClose}/>
}
