/** Summarize the local test driver's checked steps, not a model transcript. */
export function summarize(events) {
  const steps = Array.from({ length: 18 }, (_, step) => ({ step, status: 'not_recorded' }))
  for (const row of events) {
    if (Number.isInteger(row.step) && row.step >= 0 && row.step < steps.length) {
      steps[row.step] = { step: row.step, ms: row.ms, ...row.data }
    }
  }
  const last = events.at(-1)
  const complete = last?.event === 'end' && steps.every((s, i) => i === 2
    ? s.status === 'mocked' && s.gaps?.length === 1 && s.gaps[0].id === 'REDEDA-001'
    : s.status === 'verified') && steps[3].counts?.[0] === 202 && steps[3].counts[1] === 82
    && steps[4].count === 202 && steps[15].rows === steps[4].count
    && steps[9].evidence?.targetsBefore === 2 && steps[9].evidence.targetsAfter === 1
    && steps[10].void_count_after === 1 && steps[16].saved?.saved === true && steps[17].originalProcessGone === true
  return { result: complete ? 'smoke_with_mock' : 'incomplete', elapsedMs: last?.ms,
    bindingMs: events.find(e => e.event === 'bound')?.ms, steps }
}
