/** Local development observer. Retain only timings and selected scalar fields, never event payloads. */
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { summarize } from './stats.js'
import { classify, steps } from './steps.js'

function safe(fn) {
  try { return fn() } catch {
    console.warn('RedPCB 性能事件未记录；请检查报告完整性。')
  }
}

function snapshot(run, last, status) {
  const end = status === 'reported' ? last : null
  const spans = structuredClone(run.spans)
  if (end !== null && run.settledAt != null) spans.push({ kind: 'report', role: 'controller', start: run.settledAt, end })
  const metrics = summarize({ start: run.start, end, last, spans, retries: run.retries })
  return {
    ...run.meta, status, childStatus: run.childStatus ?? null, metrics, steps: steps(spans), spans,
    models: [...new Set(spans.filter(s => s.kind === 'model' && s.name).map(s => s.name))],
    unassigned: spans.filter(s => s.step == null && ['model', 'tool', 'wait'].includes(s.kind)).length,
  }
}

function stream(run, role, frame, now) {
  if (frame.type === 'start') {
    const span = { kind: 'model', role, step: null, start: now(), end: null, name: null, failed: null, firstMs: null }
    run.attempts.set(frame.attemptId, span)
    run.latest[role] = span
    run.spans.push(span)
    return
  }
  const span = run.attempts.get(frame.attemptId)
  if (!span) return
  if (frame.type === 'end') {
    span.end = now()
    if (frame.outcome.kind === 'abandoned' || frame.outcome.eventType === 'assistant/attempt') span.failed = true
    run.attempts.delete(frame.attemptId)
    return
  }
  const { chunk } = frame
  if (chunk.type === 'usage') {
    span.usage = Object.fromEntries(['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens'].map(key =>
      [key, Number.isSafeInteger(chunk.usage[key]) && chunk.usage[key] >= 0 ? chunk.usage[key] : null]))
  }
  if (chunk.type === 'finish') span.failed = ['error', 'aborted'].includes(chunk.reason.kind)
  if (span.firstMs === null && ((['text-delta', 'reasoning-delta'].includes(chunk.type) && chunk.text)
    || (chunk.type === 'tool-call-delta' && (chunk.argumentsDelta || chunk.name)))) span.firstMs = now() - span.start
}

/**
 * Observe the issuing controller turn and only the project assigned to this run. No session writes.
 * @param ctx Host plugin scope, owner of the live subscriptions.
 * @param options Local publisher, build metadata and monotonic clock.
 * @returns Hooks for dispatch, editor launch and binding where no paired events exist.
 */
export function registerPerformance(ctx, { output, metadata, now = () => performance.now() }) {
  const runs = new Map()
  const tools = new Map()
  const scopes = new AsyncLocalStorage()
  const arrivals = new WeakMap()
  const roleOf = (run, id) => id === run.meta.controller ? 'controller' : 'engineer'
  const save = (run, status = 'running') => {
    if (!run.active) return
    if (status !== 'running') {
      runs.delete(run.meta.controller)
      runs.delete(run.meta.engineer)
      run.active = false
    }
    safe(() => output.publish(snapshot(run, now(), status)))
  }
  function begin(session) {
    runs.set(session.id, {
      meta: { ...metadata, scenario: 'pcb-min-loop', controller: session.id, engineer: null, runId: randomUUID(),
        startedAt: new Date().toISOString(), startSource: 'turn', temperature: null },
      start: now(), spans: [], attempts: new Map(), latest: {}, retries: 0, active: false,
    })
  }
  ctx.on('agent/inbox/inserted', ({ agent, message }) => {
    if (agent.session.header.origin || message.source.kind !== 'user') return
    if (!arrivals.has(agent.session)) arrivals.set(agent.session, new Map())
    arrivals.get(agent.session).set(message.id, { start: now(), date: new Date().toISOString() })
  })
  ctx.on('agent/inbox/discarded', ({ agent, message }) => { arrivals.get(agent.session)?.delete(message.id) })
  ctx.on('agent/inbox/claimed', ({ agent, message }) => {
    const run = runs.get(agent.id)
    const queue = arrivals.get(agent.session)
    const arrival = queue?.get(message.id)
    queue?.delete(message.id)
    if (run && !run.active && arrival && !run.spans.length) {
      run.start = arrival.start
      run.meta.startedAt = arrival.date
      run.meta.startSource = 'inbox'
    }
  })
  ctx.on('session/event', (session, { type, data }) => {
    const id = session.id
    if (type === 'turn/start' && !session.header.origin && !runs.has(id)) begin(session)
    const run = runs.get(id)
    if (!run) return
    const role = roleOf(run, id)
    if (run.active && type === 'user/message' && data.source.kind === 'user' && role === 'controller') {
      save(run, 'overlapping')
      begin(session)
      return
    }
    if (type === 'llm/retry-started') run.retries++
    if (type === 'assistant/message') {
      const model = data.message.source.model
      if (run.latest[role] && typeof model === 'string' && /^[\w.:/-]{1,128}$/u.test(model)) run.latest[role].name = model
      if (role === 'controller' && run.notice) run.reply = !data.interrupted
        && !data.message.content.some(b => b.type === 'tool-call') && data.message.content.some(b => b.type === 'text' && b.text.trim())
    }
    if (role === 'controller' && type === 'user/message' && data.source.kind === 'subagent-settled'
      && data.source.senderSessionId === run.meta.engineer) run.notice = true
    if (type === 'step/start' && role === 'engineer') run.stepStart = run.spans.length
    if (type === 'step/end' && run.active) {
      if (role === 'engineer' && run.stepStart != null) {
        const batch = run.spans.slice(run.stepStart).filter(s => s.role === role)
        const targets = new Set(batch.filter(s => s.kind === 'tool' && !s.nested).map(s => s.step))
        if (targets.size === 1 && !targets.has(null)) {
          const [step] = targets
          for (const s of batch) if (s.kind === 'model' && s.failed === false) s.step = step
        }
        run.stepStart = null
      }
      save(run)
    }
    if (type !== 'turn/end' || role !== 'controller') return
    if (!run.active) runs.delete(id)
    else if (data.reason.kind !== 'completed') save(run, 'interrupted')
    else if (run.notice && run.reply && run.settledAt != null) save(run, run.childStatus === 'completed' ? 'reported' : 'interrupted')
    else save(run)
  })
  ctx.on('agent/assistant-stream', ({ agent, frame }) => {
    const run = runs.get(agent.id)
    if (run) stream(run, roleOf(run, agent.id), frame, now)
  })
  ctx.on('subagent/start', info => {
    const run = runs.get(info.id)
    if (!run || run.meta.controller !== info.parentSessionId) return
    run.activation = info.runId
    run.notice = run.reply = false
    run.settledAt = null
    run.childStatus = null
    if (run.schedule) { run.schedule.end = now(); run.schedule = null }
  })
  ctx.on('subagent/end', info => {
    const run = runs.get(info.id)
    if (!run || run.meta.controller !== info.parentSessionId || run.activation !== info.runId) return
    run.settledAt = now()
    run.childStatus = info.stopReason
    save(run)
  })
  ctx.on('agent/disposed', ({ agent }) => {
    const run = runs.get(agent.id)
    if (run?.meta.controller === agent.id) {
      save(run, 'interrupted')
      runs.delete(agent.id)
    }
  })
  ctx.on('tools/execute', (exec, next) => {
    const id = exec.agent?.id
    const run = runs.get(id)
    if (!run) return next()
    const span = safe(() => {
      const parent = scopes.getStore()
      const nested = parent?.run === run && parent.span.role === roleOf(run, id) && parent.span.end === null
      const item = { kind: 'tool', role: roleOf(run, id), start: now(), end: null, failed: null, nested, ...classify(exec) }
      if (nested) item.step = parent.span.step
      if (exec.name === 'rededa_project' && exec.arguments?.action === 'pcb-min-loop' && id === run.meta.controller) {
        if (run.active) { save(run, 'overlapping'); return }
        run.active = true
        run.dispatch = item
      }
      run.spans.push(item)
      tools.set(exec.token, { run, item })
      if (item === run.dispatch) save(run)
      return item
    })
    return span ? scopes.run({ run, span }, next) : next()
  })
  ctx.on('tools/result', (exec, result) => {
    const pending = tools.get(exec.token)
    if (!pending) return
    tools.delete(exec.token)
    const { run, item } = pending
    item.end = now()
    const status = result.value?.status
    item.failed = result.isError || ['failed', 'error', 'blocked', 'unavailable', 'unverified'].includes(status)
    if (status === 'unknown') item.failed = null
    if (status === 'mocked') item.mocked = true
    if (item === run.dispatch) {
      run.spans.push({ kind: 'dispatch', role: 'controller', start: item.start, end: item.end })
      if (status !== 'assigned') save(run, 'dispatch_failed')
    }
  })
  ctx.on('user-questions/request', async (request, next) => {
    const run = runs.get(request.agent?.id)
    if (!run) return next()
    const span = { kind: 'wait', role: roleOf(run, request.agent.id), start: safe(now) ?? null, end: null, blocking: null }
    run.spans.push(span)
    try {
      const answer = await next()
      if (answer?.answers?.length && !request.signal?.aborted && !request.wait?.timed && span.role === 'engineer') span.blocking = true
      return answer
    } finally { span.end = safe(now) ?? null }
  }, { prepend: true })
  ctx.effect(() => () => {
    for (const run of runs.values()) save(run, 'interrupted')
    runs.clear()
    tools.clear()
    scopes.disable()
    return output.flush()
  }, 'redpcb: flush local timing reports')
  return {
    assign(controller, engineer) {
      safe(() => {
        const run = runs.get(controller)
        if (!run?.active || run.meta.engineer) return
        run.meta.engineer = engineer
        runs.set(engineer, run)
        run.schedule = { kind: 'schedule', role: 'engineer', start: now(), end: null }
        run.spans.push(run.schedule)
      })
    },
    async measure(id, kind, operation) {
      const run = runs.get(id)
      if (!run?.active) return operation()
      const span = { kind, role: 'engineer', start: safe(now) ?? null, end: null }
      run.spans.push(span)
      try {
        return await operation(value => { run.meta.temperature = value })
      } finally { span.end = safe(now) ?? null }
    },
  }
}
