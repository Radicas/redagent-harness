import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { registerBusinessPolicy } from '../business-policy.js'

const resolve = createRequire(new URL('../../../packages/core/tools/package.json', import.meta.url)).resolve
const load = name => import(pathToFileURL(resolve(name)).href)
const { Context } = await load('@deepseek-ai/cordis')
const { default: Projection } = await load('@deepseek-ai/dsh-session-projection')
const { default: SystemPrompt } = await load('@deepseek-ai/dsh-system-prompt')
const { default: Tools } = await load('@deepseek-ai/dsh-tools')
const native = await load('@deepseek-ai/dsh-tool-registry-native')
const { executeModelToolFixture, executeDefinitionFixture } = await load('@deepseek-ai/dsh-tool-testkit')

test('RedAgent denies side channels at dispatch but permits only the design handoff route', async () => {
  const ctx = new Context()
  const id = `rededa-${'a'.repeat(64)}`
  const name = `pcb-${'a'.repeat(24)}`
  const make = (id, header = {}) => ({ id, session: { id, header, isOwnSeq: () => true } })
  const root = make('controller'), child = make(id, { origin: 'subagent', delegationDepth: 1, parentSession: root.id, cwd: 'C:/pcb' }), other = make('helper', { origin: 'subagent' })
  const agents = new Map([root, child, other].map(a => [a.id, a]))
  const catalog = [{ id, name, mode: 'continuable', label: `RedPCB project ${id}` }]
  const calls = []
  const dangerous = ['pwsh', 'edit', 'read', 'write', 'run_code', 'workflow', 'subagent', 'subagent_fork', 'schedule_create', 'plugin_manager', 'future_tool']
  try {
    ctx.provide('agents', { get: id => agents.get(id) })
    await ctx.plugin(Projection)
    await ctx.plugin(SystemPrompt, {})
    await ctx.plugin(Tools)
    await ctx.plugin(native)
    const safePcb = 'mcp__pcb__inspect'
    const readSkill = 'rededa_read_skill', listSkills = 'rededa_list_skills'
    const askProject = 'rededa_ask_user', setMode = 'rededa_set_interaction_mode', answerProject = 'rededa_answer_question', projectStatus = 'rededa_project_status'
    const definitions = new Map([...dangerous, 'rededa_project', 'rededa_project_instance', 'rededa_assign_action', 'rededa_approve_write', 'send_message', 'interrupt_agent', 'ask_user_question', askProject, setMode, answerProject, projectStatus, listSkills, readSkill, safePcb, 'mcp__pcb__foreign'].filter(n => n !== 'run_code').map(name => [name, {
      name, description: name, parameters: { type: 'object' }, output: { schema: { type: 'object' }, render: () => [{ type: 'text', text: 'ok' }] },
      execute: async () => { calls.push(name); return {} },
    }]))
    const provider = ctx.plugin({ inject: ['tools'], apply(inner) { for (const tool of definitions.values()) inner.tools.register(tool) } })
    await provider
    const fiber = ctx.plugin({ inject: ['tools', 'agents'], apply(inner) { registerBusinessPolicy(inner, {
      isBoundDefinition: (agent, d) => agent === child && d === definitions.get(safePcb),
      isBusinessDefinition: (agent, d) => agent === child && [definitions.get(listSkills), definitions.get(readSkill)].includes(d),
      isInteractionDefinition: (agent, d) => (agent === child && d === definitions.get(askProject))
        || (agent === root && [definitions.get(setMode), definitions.get(answerProject)].includes(d)),
      isStatusDefinition: (agent, d) => agent === root && d === definitions.get(projectStatus),
      isManagedChild: agent => agent === child,
      projectCatalog: agent => agent === root ? catalog : [],
    }) } })
    await fiber
    const run = async (agent, name, args = {}) => {
      const before = calls.length
      const result = await executeModelToolFixture(ctx, { callId: 'call', name, arguments: args, agent, signal: new AbortController().signal })
      assert.equal(calls.length - before, result.isError ? 0 : 1)
      return !result.isError
    }
    for (const n of dangerous) for (const a of [root, child, other, undefined]) assert.equal(await run(a, n), false, n)
    assert.equal(await run(root, 'rededa_project'), true)
    assert.equal(await run(child, 'rededa_project'), false)
    assert.equal(await run(root, 'rededa_project_instance'), false)
    assert.equal(await run(child, 'rededa_project_instance'), true)
    assert.equal(await run(other, 'rededa_project_instance'), false)
    assert.equal(await run(root, 'rededa_assign_action'), false)
    assert.equal(await run(child, 'rededa_assign_action'), false)
    assert.equal(await run(root, 'rededa_approve_write'), false)
    assert.equal(await run(child, 'rededa_approve_write'), false)
    assert.equal(await run(child, safePcb), true)
    assert.equal(await run(root, safePcb), false)
    assert.equal(await run(child, 'mcp__pcb__foreign'), false)
    assert.equal(await run(child, readSkill), true)
    assert.equal(await run(root, readSkill), false)
    assert.equal(await run(child, listSkills), true)
    assert.equal(await run(root, listSkills), false)
    assert.equal(await run(child, askProject), true)
    assert.equal(await run(root, askProject), false)
    assert.equal(await run(root, setMode), true)
    assert.equal(await run(child, setMode), false)
    assert.equal(await run(root, answerProject), true)
    assert.equal(await run(child, answerProject), false)
    assert.equal(await run(root, projectStatus), true)
    assert.equal(await run(child, projectStatus), false)
    assert.equal(await run(root, 'send_message', { agent: name, message: 'draw' }), true)
    assert.equal(await run(root, 'send_message', { agent: other.id }), false)
    assert.equal(await run(child, 'send_message', { agent: 'lead' }), true)
    assert.equal(await run(child, 'send_message', { agent: other.id }), false)
    assert.equal(await run(root, 'interrupt_agent', { agent: name }), true)
    assert.equal(await run(root, 'interrupt_agent', { agent: other.id }), false)
    assert.equal(await run(child, 'interrupt_agent', { agent: name }), false)
    assert.equal(await run(other, 'ask_user_question'), false)
    assert.equal(await run({ ...root }, 'ask_user_question'), false)
    assert.equal(await run(root, 'ask_user_question'), true)
    assert.equal(await run(child, 'ask_user_question'), false)
    agents.delete(child.id)
    assert.equal(await run(root, 'send_message', { agent: name }), true, 'cold continuation follows durable catalog')
    catalog.length = 0
    assert.equal(await run(root, 'send_message', { agent: name }), false)
    const before = calls.length
    const script = await executeDefinitionFixture(ctx, definitions.get('pwsh'), { name: 'pwsh', arguments: {}, agent: root, parent: {}, callId: 'nested', signal: new AbortController().signal })
    assert.equal(script.isError, true, 'cached nested PTC definition goes through the same monotonic guard')
    assert.equal(calls.length, before)
    await fiber.dispose()
    assert.equal(await run(root, 'pwsh'), true, 'unrelated deployment without this bundle is unchanged')
  } finally { await ctx.fiber.dispose() }
})
