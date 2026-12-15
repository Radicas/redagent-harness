/** Offline comparison of operator-reviewed min-loop trials. No editor or model calls. */
function median(values) {
  if (values.length < 3) return null
  const sorted = values.toSorted((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/**
 * @param trials One externally controlled workload, each entry containing a report and explicit business acceptance.
 * @returns Per-condition samples and medians. Reject duplicate IDs rather than double-counting a checkpoint.
 */
export function baseline(trials) {
  const seen = new Set()
  const groups = new Map()
  for (const { report, accepted } of trials) {
    const { runId, scenario, temperature, commit, models, hostVersion, businessVersion, startSource, status, metrics } = report
    if (scenario !== 'pcb-min-loop' || !runId || !Array.isArray(models)) throw Error('invalid min-loop report')
    if (seen.has(runId)) throw Error('duplicate run id')
    seen.add(runId)
    const conditions = { temperature, commit, hostVersion, businessVersion, startSource, models: models.toSorted() }
    const key = JSON.stringify(conditions)
    if (!groups.has(key)) groups.set(key, { conditions, samples: [] })
    const { netMs, totalMs, waitMs, modelCount } = metrics
    const valid = accepted === true && status === 'reported' && ['cold', 'hot'].includes(temperature)
      && ['inbox', 'turn'].includes(startSource) && !!commit && !!hostVersion && !!businessVersion && models.length > 0
      && Number.isSafeInteger(modelCount) && modelCount > 0 && [netMs, totalMs, waitMs].every(t => Number.isFinite(t) && t >= 0)
      && Math.abs(totalMs - waitMs - netMs) < 0.001
    groups.get(key).samples.push({ runId, status, accepted: accepted ?? null, valid, netMs, totalMs, waitMs, modelCount })
  }
  return [...groups.values()].map(group => {
    const valid = group.samples.filter(row => row.valid)
    return { ...group, attempts: group.samples.length, eligible: valid.length,
      netMs: median(valid.map(row => row.netMs)), modelCount: median(valid.map(row => row.modelCount)) }
  })
}
