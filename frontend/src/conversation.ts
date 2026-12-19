/** Resolve only unambiguous numeric follow-ups in the same local conversation.
 * Never invent which business lever or direction the owner meant. */
export function resolveFollowUp(message: string, previousQuestion?: string): string {
  if (!previousQuestion) return message
  // Keep bare lists scoped to an immediately preceding repeat-customer question.
  if(/repeat (?:customers?|buyers?|visits?)|(?:customers?|buyers?) .*more than once/i.test(previousQuestion)&&
    /^[a-z0-9_-]{1,12}(?:\s*[,→]\s*[a-z0-9_-]{1,12})+[.!]?$/i.test(message.trim())&&message.length<950)
    return 'Purchase records. Customer IDs: '+message.trim()
  // Carry topic and constraints in this thread only, without forwarding old messages.
  const locked=/without.{0,40}pric|(?:keep|hold|no|don.t|avoid|fixed|leave).{0,30}pric|pric\w* (?:fixed|unchanged|constant|stay)/i
  const repeat=/retention|repeat (?:visits?|business|customers?)|churn|loyalty|coming back|retain.*customer/i
  const reset=/new topic|allow price changes|prices? (?:can|may) change|forget (?:that|the constraint)/i
  if(!reset.test(message)&&locked.test(previousQuestion)){
    const carry=repeat.test(previousQuestion)&&!repeat.test(message)&&/^(?:and|how|why|what|tell|can|try|measure|another|give|explain|which|show|would|could|then|ok)/i.test(message.trim())
    const resolved=[carry?'Customer retention.':'',message,locked.test(message)?'':'Keep prices fixed.'].filter(Boolean).join(' ')
    return resolved.length<=1000?resolved:'Keep prices fixed. Please clarify the shorter question.'
  }
  const next = /^(?:what about|how about|and|try)\s+(\d+(?:\.\d+)?)\s*(?:%|percent)(?:\s+instead)?[?!.\s]*$/i.exec(message.trim())
  if (!next) return message
  const priorPercent = [...previousQuestion.matchAll(/\d+(?:\.\d+)?\s*(?:%|percent\b)/gi)]
  if (priorPercent.length !== 1) return message
  if (!/\b(?:price\w*|ad\w*|rent|wage\w*|suppl\w*|sales|demand|volume|customers)\b/i.test(previousQuestion)) return message
  if (!/\b(?:raise|increase|up|cut|lower|reduce|drop|fall|rise|decrease|grow)\w*\b/i.test(previousQuestion)) return message
  return previousQuestion.replace(priorPercent[0][0], next[1] + '%')
}

/** Only calculate an explicitly scoped return rate. Never infer cohorts from demand. */
export function measuredReturns(text:string,previous?:string){
  if(!previous||!/retention|repeat visits|churn/i.test(previous))return
  const match=/^(\d{1,9}) (?:of|out of) (\d{1,9}) (?:eligible )?(?:customers )?returned within 30 days[.!]?$/i.exec(text.trim())
  if(!match)return
  const returned=Number(match[1]),eligible=Number(match[2])
  if(!eligible||returned>eligible)return 'Check the counts. The eligible group must be positive and at least as large as the number who returned.'
  return 'Your reported 30-day return rate is '+(100*returned/eligible).toFixed(1)+'% ('+returned+' ÷ '+eligible+'). This assumes every first-time customer had 30 days to return. Compare with an earlier group using the same window before attributing a change to the test.'
}

type ThreadLine = { from: 'owner'; text: string; resolvedQuestion?: string } | { from: 'bot'; reply: { reply: string } } | { from: 'notes' }

/**
 * The last lines of a chat thread, oldest first, in the shape the server accepts. Sent with a question so an advisor
 * can follow a follow-up. Notes search results are left out: they are not part of the talk with the advisor.
 */
export function recentTurns(thread: readonly ThreadLine[], keep = 6): { speaker: 'owner' | 'advisor'; text: string }[] {
  const turns: { speaker: 'owner' | 'advisor'; text: string }[] = []
  for (const line of thread) {
    const text = line.from === 'owner' ? (line.resolvedQuestion ?? line.text) : line.from === 'bot' ? line.reply.reply : ''
    // Counted in whole characters, so a cut never splits one and the server's 1,400 limit always holds.
    const clipped = Array.from(text.trim()).slice(0, 1400).join('')
    if (clipped && line.from !== 'notes') turns.push({ speaker: line.from === 'owner' ? 'owner' : 'advisor', text: clipped })
  }
  return turns.slice(-keep)
}
