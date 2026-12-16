/** Sequential pilot. Only the simulated editor fixture supplies a dispatcher. */

/**
 * Run a checked segment once, retaining evidence even when a later step fails.
 * @param plan - Static preview, never an execution permit.
 * @param options - Host admission, scoped dispatcher, domain checks and cancellation.
 * @returns A report of attempted and unstarted steps, without retries.
 */
export async function runSequence(plan, { signal, admission, dispatch, checks, restored }) {
  if (plan.status !== 'validated') return { ...plan, steps: [] }
  const steps = plan.steps.map(({ skill, version }) => ({ skill, version, status: 'not_started' }))
  const started = performance.now()
  const finish = (status, reason) => ({ status, ...(reason === undefined ? {} : { reason }), steps, elapsedMs: performance.now() - started })
  for (const [index, step] of plan.steps.entries()) {
    const reason = signal.aborted ? 'cancelled' : admission(plan.steps.slice(index))
    if (reason) return finish(index ? 'stopped' : 'blocked', reason)
    const row = steps[index]
    if (restored && index === 1) {
      Object.assign(row, { status: 'verified', restored: true, result: restored.result })
      continue
    }
    const begin = performance.now()
    try {
      row.result = await dispatch(step, index, checkpoint => checks.before(index, checkpoint, steps))
      row.status = row.result.status
    } catch (error) {
      row.status = 'unknown'
      row.error = error.name
      return finish('unknown', 'dispatch_interrupted')
    } finally { row.elapsedMs = performance.now() - begin }
    if (row.status !== 'verified') return finish(row.status === 'unknown' ? 'unknown' : 'stopped', row.result.reason ?? row.status)
  }
  const issue = checks.final(steps)
  return issue ? finish('unverified', issue) : finish('verified')
}
