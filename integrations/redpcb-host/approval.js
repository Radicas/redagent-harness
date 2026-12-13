/** Resolve only the two RedAgent presets, never a generic approval or sandbox knob. */
export function rededaMode(ctx, session) {
  const mode = ctx.get('permissionPresets')?.current(session)
  return ['rededa-restricted','rededa-autonomous'].includes(mode) ? mode : undefined
}

/** Decide a controller project launch: autonomy is a standing grant, restriction asks once. */
export async function approveOnce(ctx, exec, toolName, reason) {
  try {
    const header = exec.agent?.session?.header
    if (!header || header.origin !== undefined || header.parentSession !== undefined || exec.signal?.aborted) return false
    const mode = rededaMode(ctx, exec.agent.session)
    if (mode === 'rededa-autonomous') return true
    if (mode !== 'rededa-restricted') return false
    const decision = await ctx.get('approval')?.request({ agent: exec.agent, callId: exec.callId, signal: exec.signal, toolName, reason })
    return decision === 'allowed-once' && !exec.signal?.aborted && rededaMode(ctx, exec.agent.session) === mode
  } catch (error) { return false } // Missing decision service or audit leaves the editor untouched.
}
