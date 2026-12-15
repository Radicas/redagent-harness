/** Pure elapsed-time and per-call statistics for one RedPCB run. */
const roles = ['controller', 'engineer']

function duration({ start, end }) {
  return Number.isFinite(start) && Number.isFinite(end) && end >= start ? end - start : null
}

/**
 * @param spans Intervals on the same monotonic clock.
 * @returns Covered milliseconds, zero for no intervals or null for incomplete coverage data.
 */
export function unionMs(spans) {
  let right = -Infinity
  let ms = 0
  for (const span of spans.toSorted((a, b) => a.start - b.start)) {
    if (duration(span) === null) return null
    ms += Math.max(0, span.end - Math.max(right, span.start))
    right = Math.max(right, span.end)
  }
  return ms
}

// A tool can contain its own approval wait. Only another role's work masks it.
function deductibleMs(waits, work) {
  if (waits.some(w => typeof w.blocking !== 'boolean')) return null
  const blocking = waits.filter(w => w.blocking)
  if (!blocking.length) return 0
  const events = []
  for (const span of [...blocking, ...work]) {
    if (duration(span) === null) return null
    const group = span.kind === 'wait' ? 'waiting' : 'working'
    events.push([span.start, group, span.role, 1], [span.end, group, span.role, -1])
  }
  events.sort((a, b) => a[0] - b[0])
  const waiting = { controller: 0, engineer: 0 }
  const working = { controller: 0, engineer: 0 }
  const active = { waiting, working }
  let previous = events[0][0]
  let ms = 0
  for (const [time, group, role, delta] of events) {
    if ((waiting.controller && !working.engineer) || (waiting.engineer && !working.controller)) {
      ms += time - previous
    }
    active[group][role] += delta
    previous = time
  }
  return ms
}

function sum(values) {
  return values.length && values.every(Number.isFinite) ? values.reduce((a, b) => a + b) : null
}

/**
 * @param spans Calls selected by the caller, excluding nested tools when counting outer calls.
 * @returns Outcome counts and cumulative timings, with null timings for absent or incomplete samples.
 */
export function calls(spans) {
  const times = spans.map(duration)
  const ms = sum(times)
  return {
    count: spans.length,
    ms,
    avgMs: ms === null ? null : ms / spans.length,
    maxMs: ms === null ? null : times.reduce((a, b) => Math.max(a, b)),
    failedCount: spans.filter(s => s.failed === true).length,
    unknownCount: spans.filter(s => s.failed == null).length,
  }
}

function models(spans) {
  const stats = calls(spans)
  const first = sum(spans.map(s => s.firstMs))
  const tokens = key => sum(spans.map(s => s.usage?.[key]))
  return {
    modelCount: stats.count, modelMs: stats.ms, modelWallMs: unionMs(spans),
    modelAvgMs: stats.avgMs, modelMaxMs: stats.maxMs,
    modelFailedCount: stats.failedCount, modelUnknownCount: stats.unknownCount,
    firstAvgMs: first === null ? null : first / spans.length,
    inputTokens: tokens('inputTokens'), outputTokens: tokens('outputTokens'),
    cacheReadTokens: tokens('cacheReadTokens'), cacheWriteTokens: tokens('cacheWriteTokens'),
  }
}

function ranking(spans) {
  return spans.map(s => ({ name: s.name, role: s.role, step: s.step, ms: duration(s), failed: s.failed }))
    .filter(s => s.ms !== null).sort((a, b) => b.ms - a.ms)
}

function breakdown(spans, keys, field) {
  return Object.fromEntries(keys.map(key => [key, calls(spans.filter(s => s[field] === key))]))
}

/**
 * @param run Monotonic millisecond timestamps and spans; last is an observation, not a completion.
 * @returns Cumulative call durations, wall-time unions and known outcomes. Missing samples or
 * incomplete measurements yield null; rankings include only measured durations.
 */
export function summarize(run) {
  const totalMs = duration(run)
  const observedMs = duration({ start: run.start, end: run.end ?? run.last })
  const spans = run.spans.filter(s => s.kind !== 'tool' || !s.nested)
  const ofKind = kind => spans.filter(s => s.kind === kind)
  const model = ofKind('model')
  const tools = ofKind('tool')
  const tool = calls(tools)
  const clip = t => Math.min(run.end ?? run.last, Math.max(run.start, t))
  const window = spans.map(s => duration(s) === null ? s : { ...s, start: clip(s.start), end: clip(s.end) })
  const waits = window.filter(s => s.kind === 'wait')
  const waitMs = deductibleMs(waits, window.filter(s => s.kind !== 'wait'))
  const covered = unionMs(window)
  const nested = run.spans.filter(s => s.kind === 'tool' && s.nested)
  const phase = kind => {
    const group = ofKind(kind)
    return group.length ? unionMs(group) : null
  }
  const names = Map.groupBy(tools.filter(s => s.name), s => s.name)
  return {
    totalMs, observedMs, waitMs, waitWallMs: unionMs(waits),
    netMs: totalMs === null || waitMs === null ? null : totalMs - waitMs,
    unclassifiedMs: observedMs === null || covered === null ? null : Math.max(0, observedMs - covered),
    launchMs: phase('launch'), bindingMs: phase('binding'), scheduleMs: phase('schedule'),
    dispatchMs: phase('dispatch'), reportMs: phase('report'),
    ...models(model),
    byRole: Object.fromEntries(roles.map(role => [role, models(model.filter(s => s.role === role))])),
    modelRanking: ranking(model),
    toolCount: tool.count, toolMs: tool.ms, toolWallMs: unionMs(tools),
    toolAvgMs: tool.avgMs, toolMaxMs: tool.maxMs,
    toolFailedCount: tool.failedCount, toolUnknownCount: tool.unknownCount,
    nestedToolCount: run.spans.length - spans.length,
    nestedByCategory: breakdown(nested, ['MCP', 'CLI', 'Skill', 'Capability', 'other'], 'category'),
    nestedByAccess: breakdown(nested, ['query', 'write'], 'access'),
    allMcp: calls([...tools, ...nested].filter(s => s.category === 'MCP')),
    toolRetries: null,
    byCategory: breakdown(tools, ['MCP', 'CLI', 'Skill', 'Capability', 'other'], 'category'),
    byAccess: breakdown(tools, ['query', 'write'], 'access'),
    toolRanking: ranking(tools),
    repeatedTools: [...names].filter(([, group]) => group.length > 1)
      .map(([name, group]) => ({ name, count: group.length })).sort((a, b) => b.count - a.count),
    retries: run.retries ?? null,
  }
}
