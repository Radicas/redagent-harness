/** Run with `node --test integrations/redpcb-host/tests/bound-registration.test.mjs`. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { registerMcpTools } from '../mcp-tools.js'
import { registerBindingPrompt } from '../prompt.js'

const resolve = createRequire(new URL('../../../packages/core/tools/package.json', import.meta.url)).resolve
const load = name => import(pathToFileURL(resolve(name)).href)
const { Context } = await load('@deepseek-ai/cordis')
const { default: Projection } = await load('@deepseek-ai/dsh-session-projection')
const { default: SystemPrompt } = await load('@deepseek-ai/dsh-system-prompt')
const { default: Tools } = await load('@deepseek-ai/dsh-tools')
const native = await load('@deepseek-ai/dsh-tool-registry-native')
const { executeToolFixture } = await load('@deepseek-ai/dsh-tool-testkit')

const targetId = `rededa-${'a'.repeat(64)}`

test('design tools appear only for the conversation with a ready binding', async () => {
  const ctx = new Context()
  const live = new Map()
  const make = id => {
    const agent = { id, session: { id } }
    live.set(id, agent)
    return agent
  }
  const target = make(targetId)
  const otherDesign = make(`rededa-${'b'.repeat(64)}`)
  const main = make('controller')
  const calls = []
  const definitions = [{
    name: 'mcp__pcb__ecad_list',
    description: 'List design objects',
    parameters: { type: 'object' },
    output: { schema: { type: 'object' }, render: () => [{ type: 'text', text: 'ok' }] },
    execute: async (args, exec) => { calls.push([exec.agent.id, args]); return { status: 'ok' } },
  }]
  const bindings = {
    ensure: id => ({ status: 'ready', definitions: id === targetId ? definitions : [], tools: [] }),
    describe: () => undefined,
    dispose: () => {},
  }
  const projectSessionId = agent => agent?.id === target.id ? agent.id : undefined
  try {
    ctx.provide('agents', { get: id => live.get(id) })
    await ctx.plugin(Projection)
    await ctx.plugin(SystemPrompt, {})
    await ctx.plugin(Tools)
    await ctx.plugin(native)
    const fiber = ctx.plugin({ inject: ['tools'], apply(inner) { registerMcpTools(inner, { bindings, projectSessionId }) } })
    await fiber
    assert.deepEqual(ctx.tools.getAll(target).map(tool => tool.name), ['mcp__pcb__ecad_list'])
    for (const agent of [main, otherDesign, undefined]) assert.deepEqual(ctx.tools.getAll(agent), [])
    const result = await executeToolFixture(ctx, {
      callId: 'call', name: 'mcp__pcb__ecad_list', arguments: { limit: 1 }, agent: target, signal: new AbortController().signal,
    })
    assert.equal(result.isError, false)
    assert.deepEqual(calls, [[target.id, { limit: 1 }]])
    await fiber.dispose()
    assert.equal(ctx.tools.get('mcp__pcb__ecad_list', target), undefined)
  } finally {
    await ctx.fiber.dispose()
  }
})

test('a stale binding failure takes precedence over a live tool list in the project prompt', () => {
  let section
  const session = { id: targetId, header: { origin: 'subagent' } }
  const project = { instance: { phase: 'failed', failureCode: 'BINDING_NOT_READY' }, assignment: { action: 'create' }, designPath: 'C:/demo.rpcb' }
  const info = { status: 'ready', autonomous: true, tools: ['mcp__pcb__edit'], designPath: project.designPath }
  registerBindingPrompt({ effect: f => f(), systemPrompt: { section: s => { section = s } } }, {
    bindings: { ensure: () => info, describe: () => info }, projectSessionId: s => s.id, projectOf: () => project,
  })
  const render = () => section.text({ session })
  assert.match(render(), /rededa_project_instance.*create.*demo\.rpcb/u)
  assert.doesNotMatch(render(), /Tools available|invoke the available bound operation/u)
  project.instance = { phase: 'ready' }
  info.status = 'connecting'
  assert.match(render(), /rededa_project_instance/u)
  info.status = 'ready'
  assert.match(render(), /Tools available/u)
  project.instance = { phase: 'unknown' }
  assert.doesNotMatch(render(), /rededa_project_instance|Tools available/u)
})

test('the binding prompt states the design and forbids asking the user for environment facts', () => {
  let options
  let described = { status: 'ready', reason: undefined, designPath: 'C:/pcb/123.rpcb', tools: ['mcp__pcb__ecad_list'], totalTools: 1 }
  const ctx = {
    effect: callback => { callback(); return () => {} },
    systemPrompt: { section: value => { options = value; return () => {} } },
  }
  registerBindingPrompt(ctx, {
    bindings: { ensure: () => ({}), describe: () => described },
    projectSessionId: session => session.id === targetId ? targetId : undefined,
  })
  const text = options.text({ session: { id: targetId } })
  assert.match(text, /Design: C:\/pcb\/123\.rpcb/u)
  assert.match(text, /mcp__pcb__ecad_list/u)
  assert.match(text, /Do not ask the user for the design path/u)
  assert.equal(options.text({ session: { id: 'controller' } }), '')
  assert.doesNotMatch(text, /Autonomous access/u)
  described.autonomous = true
  assert.match(options.text({ session: { id: targetId, header: { origin: 'subagent' } } }), /Autonomous access: use file and shell tools/u)

  described = { status: 'unavailable', reason: 'ambiguous', designPath: undefined, tools: [], totalTools: 0 }
  const unavailable = options.text({ session: { id: targetId } })
  assert.match(unavailable, /more than one open editor matches this design/u)
  assert.match(unavailable, /Report this state instead of searching/u)
  assert.doesNotMatch(unavailable, /Tools available/u)
})
