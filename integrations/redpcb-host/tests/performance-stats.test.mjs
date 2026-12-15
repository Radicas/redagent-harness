import assert from 'node:assert/strict'
import { test } from 'node:test'
import { calls, summarize, unionMs } from '../performance/stats.js'

const run = spans => summarize({ start: 0, end: 100, last: 100, retries: 2, spans })
const span = (kind, start, end, fields) => ({ kind, start, end, role: 'controller', failed: false, ...fields })

test('step aggregates distinguish empty coverage from missing call measurements', () => {
  assert.equal(unionMs([]), 0)
  assert.equal(calls([]).ms, null)
  const open = [span('tool', 5, null)]
  assert.equal(unionMs(open), null)
  assert.equal(calls(open).count, 1)
  assert.equal(calls(open).ms, null)
})

test('concurrent calls accrue separately but cover wall time only once', () => {
  const s = run([
    span('model', 20, 70, { role: 'engineer' }), span('model', 0, 40),
    span('tool', 50, 80), span('tool', 60, 90), span('tool', 65, 69, { nested: true }),
  ])
  assert.deepEqual([s.modelCount, s.modelMs, s.modelWallMs], [2, 90, 70])
  assert.deepEqual([s.toolCount, s.toolMs, s.toolWallMs, s.nestedToolCount], [2, 60, 40, 1])
  assert.deepEqual([s.totalMs, s.netMs, s.unclassifiedMs], [100, 100, 10])
})

test('deduct only blocking wait union outside concurrent work of the other role', () => {
  const s = run([
    span('tool', 0, 70), span('wait', 10, 40, { blocking: true }),
    span('wait', 30, 70, { blocking: true }), span('wait', 65, 90, { blocking: false }),
    span('model', 20, 35, { role: 'engineer' }), span('tool', 30, 40, { role: 'engineer' }),
  ])
  assert.deepEqual([s.waitWallMs, s.waitMs, s.netMs, s.unclassifiedMs], [80, 40, 60, 10])
})

test('unknown blocking or missing wait end prevents a net duration', () => {
  for (const wait of [span('wait', 1, 20), span('wait', 1, null, { blocking: true })]) {
    const s = run([wait])
    assert.equal(s.netMs, null)
    assert.equal(s.waitMs, null)
    assert.equal(s.totalMs, 100)
  }
})

test('interruption preserves observed time and counts without closing open calls', () => {
  const s = summarize({ start: 12, end: null, last: 42, spans: [span('model', 12, null, { failed: null })] })
  assert.equal(s.observedMs, 30)
  assert.equal(s.modelCount, 1)
  for (const key of ['totalMs', 'netMs', 'modelMs', 'modelAvgMs', 'modelMaxMs', 'modelWallMs', 'unclassifiedMs', 'retries']) {
    assert.equal(s[key], null, key)
  }
  assert.deepEqual(s.modelRanking, [])
})

test('per-role model timing, first response, and independently missing token counters', () => {
  const usage = { inputTokens: 8, outputTokens: 3, cacheReadTokens: 0, cacheWriteTokens: 1 }
  const s = run([
    span('model', 0, 20, { name: 'a', firstMs: 0, usage }),
    span('model', 20, 60, { name: 'b', role: 'engineer', firstMs: 10, failed: true, usage: { ...usage, cacheWriteTokens: null } }),
  ])
  assert.deepEqual([s.modelAvgMs, s.modelMaxMs, s.firstAvgMs, s.modelFailedCount], [30, 40, 5, 1])
  assert.deepEqual([s.inputTokens, s.outputTokens, s.cacheReadTokens, s.cacheWriteTokens], [16, 6, 0, null])
  assert.equal(s.byRole.controller.cacheWriteTokens, 1)
  assert.equal(s.byRole.engineer.modelMs, 40)
  assert.equal(s.modelRanking[0].name, 'b')
  assert.equal(run([span('model', 5, 10)]).inputTokens, null)
  assert.equal(run([]).firstAvgMs, null)
})

test('tool breakdown distinguishes unknown outcomes, failures, repeats and reported retries', () => {
  const s = run([
    span('tool', 0, 10, { name: 'read', category: 'MCP', access: 'query', failed: null }),
    span('tool', 10, 15, { name: 'read', category: 'CLI', access: 'query' }),
    span('tool', 15, 30, { name: 'move', category: 'Capability', access: 'write', failed: true, step: 4 }),
    span('tool', 16, 18, { name: 'move', category: 'MCP', nested: true }),
  ])
  assert.deepEqual([s.toolAvgMs, s.toolMaxMs, s.toolFailedCount, s.toolUnknownCount], [10, 15, 1, 1])
  assert.equal(s.byCategory.MCP.count, 1)
  assert.equal(s.nestedByCategory.MCP.ms, 2)
  assert.equal(s.allMcp.count, 2)
  assert.equal(s.allMcp.ms, 12)
  assert.equal(s.toolRetries, null)
  assert.equal(s.byAccess.query.ms, 15)
  assert.equal(s.byAccess.write.failedCount, 1)
  assert.deepEqual(s.toolRanking[0], { name: 'move', role: 'controller', step: 4, ms: 15, failed: true })
  assert.deepEqual(s.repeatedTools, [{ name: 'read', count: 2 }])
  assert.equal(s.retries, 2)
})

test('phase unions classify overlapping work without assuming unobserved phases took zero time', () => {
  const s = run([span('launch', 0, 15), span('binding', 10, 20), span('binding', 15, 25), span('schedule', 40, 50)])
  assert.deepEqual([s.launchMs, s.bindingMs, s.scheduleMs, s.unclassifiedMs], [15, 15, 10, 65])
  assert.equal(run([]).launchMs, null)
  const edges = run([span('dispatch', 10, 15), span('report', 91, 100)])
  assert.deepEqual([edges.dispatchMs, edges.reportMs], [5, 9])
})

test('coverage is clipped to the observation, not the duration of unrelated work', () => {
  assert.equal(run([span('tool', -20, 20), span('model', 90, 150)]).unclassifiedMs, 70)
})
