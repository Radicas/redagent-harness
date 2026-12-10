/**
 * Full access is the user's answer to these prompts: the root session they drive already chose the
 * preset that never asks. Delegation seeds the same `never` into a managed engineer, and that child
 * must keep routing writes through its controller, so only a root session carries the grant.
 */
function standingGrant(ctx, agent) {
  const header = agent?.session?.header
  if (!header || header.origin !== undefined || header.parentSession !== undefined) return false
  const approval = ctx.get('approval')
  return typeof approval?.overrideOf === 'function' && approval.overrideOf(agent.session) === 'never'
}

/**
 * Decide one design operation on the executing Agent. Full access on a root session grants it without
 * a question; every other session needs one audited `allowed-once`. A missing approval service, failed
 * audit, withdrawn request or absent answerer denies.
 */
export async function approveOnce(ctx, exec, toolName, reason) {
  if (!exec.agent || exec.signal?.aborted) return false
  if (standingGrant(ctx, exec.agent)) return true
  try {
    const decision = await ctx.get('approval')?.request({ agent: exec.agent, callId: exec.callId, signal: exec.signal, toolName, reason })
    return decision === 'allowed-once' && !exec.signal?.aborted
  } catch (error) {
    // An approval unavailable outside an open turn or lacking its durable audit must not authorize the operation.
    return false
  }
}