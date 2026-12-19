import {useEffect, useRef, useSyncExternalStore} from 'react'
import {createSiteConversation, type SiteConversation, type SiteState} from './conversation.ts'

/** One server-backed conversation per mounted builder. Nothing is fetched until `enabled` is true. */
export function useSiteConversation(enabled: boolean): {state: SiteState, conversation: SiteConversation} {
  const ref = useRef<SiteConversation | null>(null)
  if (!ref.current) ref.current = createSiteConversation()
  const conversation = ref.current
  const state = useSyncExternalStore(conversation.subscribe, conversation.getState, conversation.getState)
  useEffect(() => {
    if (!enabled) return
    void conversation.start()
    return () => conversation.dispose() // stops polling; a remount (React StrictMode included) starts cleanly
  }, [enabled, conversation])
  return {state, conversation}
}
