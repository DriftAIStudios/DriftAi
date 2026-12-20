/** One provider (one worker, one model) per tab, shared by the studio and the landing-page chat. */
import { defaultLocalDeps, LocalProvider } from './localProvider.ts'

let shared: LocalProvider | null = null
export function localProvider(): LocalProvider {
  shared ??= new LocalProvider(defaultLocalDeps())
  return shared
}
