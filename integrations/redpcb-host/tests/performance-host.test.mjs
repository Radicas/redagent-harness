import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { registerPerformance } from '../performance/host.js'
import { buildMetadata } from '../performance/metadata.js'
import { loadBusinessActions } from '../business-actions.js'

const resolve = createRequire(new URL('../../../packages/core/tools/package.json', import.meta.url)).resolve
const { Context } = await import(pathToFileURL(resolve('@deepseek-ai/cordis')).href)
const root = { id: 'controller', header: {} }
const child = { id: 'rededa-' + 'a'.repeat(64), header: { parentSession: root.id, origin: 'subagent' } }
const activation = { parentSessionId: root.id, id: child.id, runId: 'activation' }
const secret = 'private-user-text'

test('build information fingerprints the enabled business package without storing bodies', async () => {
  const meta = await buildMetadata(loadBusinessActions({ includeDevelopment: true }))
  assert.match(meta.businessVersion, /^sha256:[a-f0-9]{64}$/)
  assert.match(meta.hostVersion, /^\d+\./)
  if (meta.commit !== null) assert.match(meta.commit, /^[a-f0-9]{40}$/)
})

function fixture(t, sink) {
  const ctx = new Context()
  const reports = []
  const output = { publish: sink ?? (r => reports.push(r)), flush: async () => {} }
  let time = 0
  const host = registerPerformance(ctx, { output, now: () => time, metadata: {} })
  t.after(() => ctx.fiber.dispose())
  const event = (session, type, data = {}) => ctx.emit('session/event', session, { type, data })
  function model(session, id, fail = false) {
    const frame = f => ctx.emit('agent/assistant-stream', { agent: { id: session.id, session }, frame: { attemptId: id, ...f } })
    frame({ type: 'start' })
    time += 2
    frame({ type: 'chunk', chunk: { type: 'text-delta', text: secret } })
    frame({ type: 'chunk', chunk: { type: 'usage', usage: { inputTokens: 4, outputTokens: 2, cacheReadTokens: 6, private: secret } } })
    time += 2
    frame({ type: 'chunk', chunk: { type: 'finish', reason: { kind: fail ? 'error' : 'stop' } } })
    if (!fail) event(session, 'assistant/message', { message: { source: { model: 'demo' }, content: [{ type: 'text', text: secret }] } })
    frame({ type: 'end', outcome: { kind: 'committed', eventType: fail ? 'assistant/attempt' : 'assistant/message' } })
  }
  async function call(session, name, args, fn) {
    const exec = { token: Symbol(), agent: { id: session.id, session }, name, arguments: args }
    const result = await ctx.waterfall('tools/execute', exec, async () => {
      time++
      const value = await fn()
      return { isError: false, value }
    })
    ctx.emit('tools/result', exec, result)
    return result.value
  }
  event(root, 'turn/start')
  event(root, 'user/message', { source: { kind: 'user' } })
  const start = () => call(root, 'rededa_project', { action: 'pcb-min-loop', netlist: secret }, () => {
    host.assign(root.id, child.id)
    time += 3
    ctx.emit('subagent/start', activation)
    return { status: 'assigned', sessionId: child.id }
  })
  return { ctx, host, reports, event, call, model, start, tick: n => { time += n } }
}

test('live Cordis events preserve attribution across turns, retries, nested dispatch and actual settlement', async t => {
  const { ctx, host, event, reports, model, call, start, tick } = fixture(t)
  model(root, 1)
  await start()
  event(root, 'turn/end', { reason: { kind: 'completed' } })
  assert.equal(reports.at(-1).status, 'running')
  model(child, 1, true)
  event(child, 'llm/retry-started')
  model(child, 2)
  await host.measure(child.id, 'launch', async () => { tick(6); return { status: 'ready' } })
  await host.measure(child.id, 'binding', async () => { tick(2); return true })
  await call(child, 'rededa_execute_capability', { skill: 'draw-rectangle-outline' }, async () => {
    await call(child, 'mcp__pcb__design_copper_rect_cc_create_v1', {}, () => ({ status: 'ok' }))
    return { status: 'mocked', gaps: [{ id: 'REDEDA-001', assumed: secret }] }
  })
  await call(child, 'rededa_ask_user', {}, async () => {
    await ctx.waterfall('user-questions/request', { agent: { id: child.id } }, async () => { tick(9); return { answers: [{ custom: secret }] } })
    return { status: 'answered' }
  })
  ctx.emit('subagent/end', { ...activation, stopReason: 'completed' })
  assert.notEqual(reports.at(-1).status, 'reported')
  event(root, 'turn/start')
  event(root, 'user/message', { source: { kind: 'subagent-settled', senderSessionId: child.id } })
  model(root, 2)
  event(root, 'turn/end', { reason: { kind: 'completed' } })
  const r = reports.at(-1)
  assert.equal(r.status, 'reported')
  assert.deepEqual(r.models, ['demo'])
  assert.equal(r.metrics.totalMs, 40)
  assert.equal(r.metrics.netMs, 31)
  assert.deepEqual([r.metrics.launchMs, r.metrics.bindingMs, r.metrics.dispatchMs, r.metrics.scheduleMs, r.metrics.reportMs], [6, 2, 4, 3, 4])
  assert.deepEqual([r.metrics.modelCount, r.metrics.modelMs, r.metrics.firstAvgMs, r.metrics.inputTokens, r.metrics.retries], [4, 16, 2, 16, 1])
  assert.equal(r.metrics.byRole.engineer.modelCount, 2)
  assert.equal(r.metrics.allMcp.count, 1)
  assert.equal(r.metrics.nestedToolCount, 1)
  assert.equal(r.steps[2].status, 'mocked')
  assert.doesNotMatch(JSON.stringify(reports), /private-user-text/)
})

test('normal projects do not publish; controller abort leaves a partial report', async t => {
  const { call, reports, start, event } = fixture(t)
  await call(root, 'rededa_project', { action: 'open' }, () => ({ status: 'assigned' }))
  assert.equal(reports.length, 0)
  await start()
  event(root, 'turn/end', { reason: { kind: 'aborted' } })
  assert.equal(reports.at(-1).status, 'interrupted')
  assert.equal(reports.at(-1).metrics.totalMs, null)
})

test('a failed publisher cannot alter a dispatch result or repeat a write', async t => {
  t.mock.method(console, 'warn', () => {})
  const { call, start } = fixture(t, () => { throw Error(secret) })
  await start()
  const write = t.mock.fn(() => ({ status: 'ok' }))
  assert.equal((await call(child, 'mcp__pcb__import_netlist', {}, write)).status, 'ok')
  assert.equal(write.mock.callCount(), 1)
})

test('same-step unique tool intent attributes a model, never a mixed batch', async t => {
  const { event, start, model, call, reports } = fixture(t)
  await start()
  for (const batch of [['import_netlist'], ['import_netlist', 'confirm_plc_ntl_comps']]) {
    event(child, 'step/start')
    model(child, 3)
    for (const raw of batch) await call(child, 'mcp__pcb__' + raw, {}, () => ({ status: 'ok' }))
    event(child, 'step/end')
  }
  assert.equal(reports.at(-1).steps[3].modelCount, 1)
  assert.equal(reports.at(-1).steps[4].modelCount, null)
})

test('native HOME observation distinguishes cold and hot startup without extra probes', async () => {
  const { createNativeAction } = await import('../launcher.js')
  for (const [lookup, mode] of [[{ status: 'ready' }, 'hot'], [{ reason: 'home_not_running' }, 'cold']]) {
    const observe = async action => action === 'lookup' ? { reason: 'not_open' } : action === 'home-lookup' ? lookup : { status: 'ready' }
    const launch = createNativeAction({ platform: 'win32', observe, install: async () => ({ args: [] }), start: async () => 1 })
    let observed
    await launch('open', 'test.rpcb', undefined, value => { observed = value })
    assert.equal(observed, mode)
  }
})

test('a queued request uses its message id across snapshots and an unrelated turn cannot close it', async t => {
  const { ctx, event, start, tick, reports } = fixture(t)
  event(root, 'turn/end', { reason: { kind: 'completed' } })
  const agent = { id: root.id, session: root }
  const message = { id: 'one', source: { kind: 'user' } }
  ctx.emit('agent/inbox/inserted', { agent, message })
  tick(10)
  event(root, 'turn/start')
  ctx.emit('agent/inbox/claimed', { agent, message: structuredClone(message) })
  await start()
  event(root, 'turn/end', { reason: { kind: 'completed' } })
  assert.equal(reports.at(-1).metrics.observedMs, 14)
  event(root, 'turn/start')
  event(root, 'user/message', { source: { kind: 'user' } })
  assert.equal(reports.at(-1).status, 'overlapping')
  assert.equal(reports.at(-1).metrics.totalMs, null)
})

test('an unanswered request cannot be subtracted and disposal retains a final partial snapshot', async t => {
  const { ctx, start, reports, tick } = fixture(t)
  await start()
  await ctx.waterfall('user-questions/request', { agent: { id: child.id } }, async () => { tick(11); return { answers: [] } })
  await ctx.fiber.dispose()
  assert.equal(reports.at(-1).status, 'interrupted')
  assert.equal(reports.at(-1).metrics.waitMs, null)
})

test('failed child is identified before the parent responds, and timed waits stay unknown', async t => {
  const { ctx, start, reports } = fixture(t)
  await start()
  await ctx.waterfall('user-questions/request', { agent: { id: child.id }, wait: { timed: true } }, async () => ({ answers: [{}] }))
  ctx.emit('subagent/end', { ...activation, stopReason: 'error' })
  assert.equal(reports.at(-1).childStatus, 'error')
  assert.equal(reports.at(-1).metrics.waitMs, null)
})

test('missing clock cannot prevent or repeat the measured operation', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  let broken = false
  t.mock.method(console, 'warn', () => {})
  const timings = registerPerformance(ctx, { output: { publish() {}, flush() {} }, now: () => {
    if (broken) throw Error('unavailable')
    return 5
  } })
  ctx.emit('session/event', root, { type: 'turn/start', data: {} })
  const exec = { agent: { id: root.id }, name: 'rededa_project', arguments: { action: 'pcb-min-loop' }, token: Symbol() }
  await ctx.waterfall('tools/execute', exec, async () => timings.assign(root.id, child.id))
  const launch = t.mock.fn(async () => 'ready')
  broken = true
  assert.equal(await timings.measure(child.id, 'launch', launch), 'ready')
  assert.equal(launch.mock.callCount(), 1)
})
