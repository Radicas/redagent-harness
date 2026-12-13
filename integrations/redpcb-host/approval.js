/** Resolve only the two RedAgent presets, never a generic approval or sandbox knob. */
export function rededaMode(ctx, session) {
  const mode = ctx.get('permissionPresets')?.current(session)
  return ['rededa-restricted','rededa-autonomous'].includes(mode) ? mode : undefined
}

/** Bind explicit controller permission selections to future project questions, never the reverse. */
export function registerModeSelection(ctx, state) {
  ctx.on('session/event', (session, event) => {
    if (event.type !== 'permission/preset' || session.header.origin !== undefined
      || session.header.parentSession !== undefined || session.id.startsWith('rededa-')) return
    const preset = event.data.preset
    if (preset !== 'rededa-autonomous' && preset !== 'rededa-restricted') return
    void state.setMode(session.id, preset === 'rededa-autonomous' ? 'autonomous' : 'restricted')
      .catch(error => console.warn('RedEDA interaction mode could not be saved:', error))
  })
}

/** Decide a legacy standalone design operation using its own RedAgent preset. */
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
