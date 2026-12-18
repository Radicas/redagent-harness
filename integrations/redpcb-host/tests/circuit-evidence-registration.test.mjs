/** Circuit report registrations follow their owning Cordis plugin lifetime. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { registerCircuitEvidence } from '../circuit-evidence.js'

const resolve = createRequire(new URL('../../../packages/core/tools/package.json', import.meta.url)).resolve
const load = name => import(pathToFileURL(resolve(name)).href)
const { Context } = await load('@deepseek-ai/cordis')
const { default: Projection } = await load('@deepseek-ai/dsh-session-projection')
const { default: SystemPrompt } = await load('@deepseek-ai/dsh-system-prompt')
const { default: Tools } = await load('@deepseek-ai/dsh-tools')
const native = await load('@deepseek-ai/dsh-tool-registry-native')
const { executeToolFixture } = await load('@deepseek-ai/dsh-tool-testkit')

test('disposing the circuit plugin removes its report tool, guard and stream and step listeners', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  const agent = { id: `rededa-${'a'.repeat(64)}`, session: { id: `rededa-${'a'.repeat(64)}` } }
  ctx.provide('agents', { get: id => id === agent.id ? agent : undefined })
  await ctx.plugin(Projection)
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(Tools)
  await ctx.plugin(native)
  let executions = 0
  const provider = ctx.plugin({ inject: ['tools'], apply(inner) {
    inner.tools.register({ name: 'pwsh', description: 'Fixture write operation', parameters: { type: 'object' },
      output: { schema: { type: 'object' }, render: () => [] },
      execute: async () => { executions++; return { status: 'ok' } } })
  } })
  await provider
  let assignmentChecks = 0
  const fiber = ctx.plugin({ inject: ['tools', 'agents'], apply(inner) {
    registerCircuitEvidence(inner, {
      projectState: { project: () => ({ assignment: { action: 'open', scenario: 'circuit-evidence' } }) },
      bindings: { currentSession: () => undefined }, runtime: { available: () => true },
      verified: candidate => candidate === agent,
      isAssigned: candidate => { assignmentChecks++; return candidate === agent },
    })
  } })
  await fiber
  const write = () => executeToolFixture(ctx, { callId: 'write-call', name: 'pwsh', arguments: {}, agent,
    signal: new AbortController().signal })
  const step = () => ctx.waterfall('agent/pre-step', { agent, turn: 1, messages: [] }, async () => ({ kind: 'enter', messages: [] }))
  const source = [{ type: 'text-delta', index: 0, text: 'unchecked provider response' }, { type: 'finish', reason: { kind: 'stop' } }]
  const stream = () => Array.fromAsync(ctx.waterfall('llm/stream', { sessionId: agent.id }, async function* () { yield* source }))
  assert.ok(ctx.tools.get('rededa_submit_circuit_report', agent))
  await step()
  assert.equal((await write()).isError, true)
  assert.equal(executions, 0)
  assert.match(JSON.stringify(await stream()), /未获得本轮有效/)
  await fiber.dispose()
  assert.equal(ctx.tools.get('rededa_submit_circuit_report', agent), undefined)
  assert.equal((await write()).isError, false)
  assert.equal(executions, 1)
  assert.deepEqual(await stream(), source)
  const before = assignmentChecks
  assert.deepEqual(await step(), { kind: 'enter', messages: [] })
  assert.equal(assignmentChecks, before)
})
