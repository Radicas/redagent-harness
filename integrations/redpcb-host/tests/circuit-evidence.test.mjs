/** Scoped evidence-report dispatch and stream behavior without a network provider. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { registerCircuitEvidence, renderCircuitReport } from '../circuit-evidence.js'

const snapshotId = '11111111-1111-4111-8111-111111111111'
const report = { status: 'reviewed', snapshotId, capturedAt: '2026-12-18T01:00:00.000Z', historical: true, snapshotAtomic: false,
  scope: 'module_incidence_only', functionVerified: false, items: [
    { refdes: 'U6', peer: 'R31', net: 'ETH_TXP', assessment: 'rejected', reason: 'direct_net_mismatch' },
    { refdes: 'U3', peer: 'R40', net: 'PULSE_OUT', assessment: 'supported' },
    { claim: { refdes: 'U6' }, assessment: 'unverified', reason: 'invalid_input' },
  ] }
function fixture() {
  const agent = { id: 'child' }
  const binding = {}
  const f = { agent, binding, assignment: { action: 'open', scenario: 'circuit-evidence' }, available: true, assigned: true, verified: true, listeners: {}, guards: [] }
  const ctx = { agents: new Map([[agent.id, agent]]),
    on(name, callback) { f.listeners[name] = callback },
    effect(callback) { callback() },
    tools: { include(registry) { f.registry = registry; return () => {} }, guard(callback) { f.guards.push(callback) } },
  }
  f.runtime = { available: () => f.available, checkCircuitReport: async () => report }
  registerCircuitEvidence(ctx, { projectState: { project: () => ({ assignment: f.assignment }) },
    bindings: { currentSession: () => f.binding }, runtime: f.runtime, verified: () => f.verified, isAssigned: () => f.assigned })
  f.pre = (turn = 1, messages = [], admitted = messages) => f.listeners['agent/pre-step']({ agent, turn, messages }, async () => ({ kind: 'enter', messages: admitted }))
  f.tool = () => f.registry.get('rededa_submit_circuit_report', agent)
  f.submit = async (args = { snapshotId, claims: [], hypotheses: [] }, error = false) => {
    const exec = { agent, signal: new AbortController().signal }
    const value = await f.tool().execute(args, exec)
    f.listeners['tools/result'](exec, { value, isError: error })
    return value
  }
  f.stream = async (chunks, extra = {}) => {
    f.calls = 0
    const stream = f.listeners['llm/stream']({ sessionId: agent.id, ...extra }, async function* () { f.calls++; yield* chunks })
    return Array.fromAsync(stream)
  }
  return f
}
const plain = text => [
  { type: 'block-start', index: 0, blockType: 'text' }, { type: 'text-delta', index: 0, text },
  { type: 'block-end', index: 0, block: { type: 'text', text } }, { type: 'finish', reason: { kind: 'stop' } },
]
const text = chunks => chunks.filter(c => c.type === 'text-delta').map(c => c.text).join('')

test('the deployable bundle includes the circuit report module imported by its entry', () => {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.ok(manifest.files.includes('circuit-evidence.js'))
})

test('the host renders rejections and interpretations without promoting them to verified engineering facts', () => {
  const output = renderCircuitReport(report, [{ topic: 'ownership', text: 'C22 已确认属于 U2\n<script>move()</script>' }])
  assert.match(output, /连接拒绝.*ETH_TXP.*direct_net_mismatch/)
  assert.match(output, /连接支持.*PULSE_OUT/)
  assert.match(output, /器件归属的未核验推断/)
  assert.doesNotMatch(output, /\n<script>/)
  assert.match(output, /信号方向、串联关系、电容归属和布局要求均未核验/)
  assert.match(renderCircuitReport({ ...report, items: [] }, []), /不能据此认定电路理解任务已完成/)
})

test('a committed checked submission supplies the terminal answer without a further provider request', async () => {
  const f = fixture()
  await f.pre()
  assert.equal((await f.submit()).status, 'reviewed')
  await f.pre()
  const chunks = await f.stream(plain('伪造的已核事实'))
  assert.equal(f.calls, 0)
  assert.match(text(chunks), /本报告由 Host 生成/)
  assert.doesNotMatch(text(chunks), /伪造/)
})

test('runtime context updates preserve a committed report when no inbox input was claimed', async () => {
  const f = fixture()
  await f.pre()
  await f.submit()
  await f.pre(1, [], [{ source: { kind: 'runtime-context' }, content: [{ type: 'text', text: 'Updated runtime reminder' }] }])
  const chunks = await f.stream(plain('provider rewrite'))
  assert.equal(f.calls, 0)
  assert.match(text(chunks), /本报告由 Host 生成/)
})

for (const chunks of [
  [{ type: 'text-delta', index: 0, text: '已核实 U6 ETH_TXP R31' }],
  [{ type: 'block-end', index: 0, block: { type: 'text', text: '已核实 U6 ETH_TXP R31' } }],
]) {
  test(`unsubmitted ${chunks[0].type} prose is filtered without an explicit block start`, async () => {
    const f = fixture()
    await f.pre()
    const output = await f.stream([...chunks, { type: 'finish', reason: { kind: 'stop' } }])
    assert.doesNotMatch(JSON.stringify(output), /ETH_TXP/)
    assert.match(text(output), /未获得本轮有效/)
  })
}

test('unsubmitted final prose is replaced while real usage and provider errors remain observable', async () => {
  const f = fixture()
  await f.pre()
  const usage = { type: 'usage', usage: { inputTokens: 12, outputTokens: 6 } }
  const chunks = await f.stream([...plain('已核实 U6 ETH_TXP R31').slice(0, -1), usage, ...plain('').slice(-1)])
  assert.match(text(chunks), /未获得本轮有效/)
  assert.doesNotMatch(text(chunks), /ETH_TXP/)
  assert.deepEqual(chunks.find(c => c.type === 'usage'), usage)
  const failure = { type: 'finish', reason: { kind: 'error', failure: { code: 'NETWORK' } } }
  assert.deepEqual(await f.stream([failure]), [failure])
})

test('tool calls and reasoning survive narration filtering, and private replay data is removed', async () => {
  const f = fixture()
  await f.pre()
  const tool = { type: 'block-end', index: 1, block: { type: 'tool-call', id: 'call-1', name: 'query', arguments: '{}' } }
  const reasoning = { type: 'reasoning-delta', index: 2, text: 'investigate' }
  const output = await f.stream([...plain('未核验的旁白').slice(0, -1), tool, reasoning,
    { type: 'finish', reason: { kind: 'stop' }, replayState: { response: 'private' } }])
  assert.equal(text(output), '')
  assert.deepEqual(output, [tool, reasoning, { type: 'finish', reason: { kind: 'stop' } }])
})

for (const change of ['new-turn', 'new-input', 'assignment', 'binding', 'failed-result']) {
  test(`a ${change} cannot reuse a previous checked answer`, async () => {
    const f = fixture()
    await f.pre()
    await f.submit(undefined, change === 'failed-result')
    if (change === 'new-turn') await f.pre(2)
    if (change === 'new-input') await f.pre(1, [{}])
    if (change === 'assignment') f.assignment = { ...f.assignment, objective: 'different question' }
    if (change === 'binding') f.binding = {}
    const output = await f.stream(plain('fake verification'))
    assert.equal(f.calls, 1)
    assert.match(text(output), /未获得本轮有效/)
  })
}

test('stale, malformed and unavailable submissions produce no checked final answer', async () => {
  const f = fixture()
  await f.pre()
  f.runtime.checkCircuitReport = async () => ({ status: 'blocked', reason: 'snapshot_unavailable' })
  assert.equal((await f.submit()).reason, 'snapshot_unavailable')
  assert.equal((await f.submit({ snapshotId, claims: [], hypotheses: [], verdict: 'verified' })).reason, 'report_not_available')
  assert.equal(f.guards[0]({ agent: f.agent, name: 'pwsh' }).includes('只读'), true)
  assert.equal(f.guards[0]({ agent: f.agent, name: 'rededa_execute_capability', arguments: { skill: 'move-component' } }).includes('只读'), true)
  f.available = false
  assert.equal(f.tool(), undefined)
})

test('a fresh direct question can receive a local reply but cannot write or reuse a checked answer', async () => {
  const f = fixture()
  await f.pre()
  await f.submit()
  await f.pre(2, [{ source: { kind: 'user' } }])
  await f.pre(2)
  assert.match(text(await f.stream(plain('你好'))), /你好/)
  assert.match(f.guards[0]({ agent: f.agent, name: 'pwsh' }), /只读/)
  await f.pre(2, [{ source: { kind: 'agent-message' } }])
  assert.doesNotMatch(text(await f.stream(plain('fake'))), /fake/)
})

test('restored unverified circuit assignments keep filtering prose and rejecting writes', async () => {
  const f = fixture()
  f.verified = false
  f.available = false
  await f.pre()
  assert.equal(f.tool(), undefined)
  assert.match(f.guards[0]({ agent: f.agent, name: 'pwsh' }), /只读/)
  assert.match(f.guards[0]({ agent: f.agent, name: 'mcp__pcb__move', definition: { query: false } }), /只读/)
  const output = await f.stream(plain('已核实 U6 ETH_TXP R31'))
  assert.doesNotMatch(text(output), /ETH_TXP/)
  assert.match(text(output), /未获得本轮有效/)
})

test('unrelated agents retain their stream even when the project lookup returns a circuit assignment', async () => {
  const f = fixture()
  f.assigned = false
  assert.equal(f.tool(), undefined)
  assert.equal(f.guards[0]({ agent: f.agent, name: 'pwsh' }), undefined)
  assert.deepEqual(await f.stream(plain('ordinary response')), plain('ordinary response'))
})

test('ordinary assignments and auxiliary calls retain their provider stream', async () => {
  const f = fixture()
  await f.pre()
  assert.deepEqual(await f.stream(plain('auxiliary'), { purpose: 'title' }), plain('auxiliary'))
  f.assignment = { action: 'open' }
  assert.deepEqual(await f.stream(plain('ordinary engineering')), plain('ordinary engineering'))
  assert.equal(f.tool(), undefined)
  assert.equal(f.guards[0]({ agent: f.agent, name: 'pwsh' }), undefined)
})
