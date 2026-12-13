/** Run with `node --test integrations/redpcb-host/registration.test.mjs` in the built source checkout. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { registerDesignTool } from './tool.js'

const resolve = createRequire(new URL('../../packages/core/tools/package.json', import.meta.url)).resolve
const load = name => import(pathToFileURL(resolve(name)).href)
const { Context } = await load('@deepseek-ai/cordis')
const { default: Projection } = await load('@deepseek-ai/dsh-session-projection')
const { default: SystemPrompt } = await load('@deepseek-ai/dsh-system-prompt')
const { default: Tools } = await load('@deepseek-ai/dsh-tools')
const native = await load('@deepseek-ai/dsh-tool-registry-native')
const { executeToolFixture } = await load('@deepseek-ai/dsh-tool-testkit')

test('native lookup, dispatch and removal isolate verified design inspections by the executing Session', async () => {
  const ctx = new Context()
  const live = new Map()
  const make = (id, origin = 'user') => {
    const agent = { id, session: { id, header: { origin } } }
    live.set(id, agent)
    return agent
  }
  const a = make(`rededa-${'a'.repeat(64)}`)
  const b = make(`rededa-${'b'.repeat(64)}`)
  const ordinary = make('main')
  const child = make(`rededa-${'c'.repeat(64)}`, 'subagent')
  const calls = []
  try {
    ctx.provide('agents', { get: id => live.get(id) })
    await ctx.plugin(Projection)
    await ctx.plugin(SystemPrompt, {})
    await ctx.plugin(Tools)
    await ctx.plugin(native)
    const fiber = ctx.plugin({ inject: ['tools', 'agents'], apply(inner) {
      registerDesignTool(inner, async (id, signal) => {
        assert.ok(signal instanceof AbortSignal)
        calls.push(id)
        return { status: 'verified', designPath: 'C:/example/123.rpcb', designName: '123' }
      }, undefined, () => () => true)
    } })
    await fiber
    const name = 'pcb_current_design'
    for (const agent of [a, b]) assert.deepEqual(ctx.tools.getAll(agent).map(tool => tool.name), [name])
    const tool = ctx.tools.get(name, a)
    for (const agent of [undefined, ordinary, child, { ...a }]) {
      assert.deepEqual(ctx.tools.getAll(agent), [])
      assert.equal(ctx.tools.get(name, agent), undefined)
      assert.deepEqual(await tool.execute({}, { agent }), { status: 'unavailable', reason: 'unbound' })
    }
    const signal = new AbortController().signal
    const dispatch = (agent, args) => executeToolFixture(ctx, { callId: 'call', name, arguments: args, agent, signal })
    const result = await dispatch(a, {})
    assert.equal(result.isError, false)
    assert.equal(JSON.parse(result.content[0].text).designName, '123')
    await dispatch(a, { sessionId: b.id })
    await dispatch(ordinary, { sessionId: b.id })
    assert.deepEqual(calls, [a.id])
    await dispatch(b, {})
    assert.deepEqual(calls, [a.id, b.id])
    await fiber.dispose()
    assert.equal(ctx.tools.get(name, a), undefined)
  } finally { await ctx.fiber.dispose() }
})
