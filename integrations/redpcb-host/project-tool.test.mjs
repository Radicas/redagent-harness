import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { registerProjectTool, resolveProjectPath } from './project-tool.js'
import { registerDesignTool } from './tool.js'
import { rededaDesignIdentity } from './identity.mjs'
import { loadBusinessActions } from './business-actions.js'
import { prepareMinLoop, validLoopImport } from './min-loop.js'
import * as plugin from './index.js'

const check = { action: 'create', name: 'demo' }
const cwd = 'D:\\Root'

test('paths default to the live cwd and support an explicit directory or complete file path', () => {
  for (const [args, target] of [
    [check, 'D:\\Root\\demo.rpcb'],
    [{ ...check, directory: 'child' }, 'D:\\Root\\child\\demo.rpcb'],
    [{ ...check, directory: 'C:/other' }, 'C:\\other\\demo.rpcb'],
    [{ action: 'open', path: '../other/new.rpcb' }, 'D:\\other\\new.rpcb'],
    [{ action: 'open', path: 'C:/my design/new.RPCB' }, 'C:\\my design\\new.RPCB'],
  ]) assert.equal(resolveProjectPath(cwd, args), target)
  for (const args of [{}, { action: 'create' }, { ...check, path: 'a.rpcb' }, { ...check, sessionId: 'other' },
    { ...check, name: '../bad' }, { ...check, name: 'NUL' }, { ...check, name: 'A.' }, { ...check, name: 'CON .rpcb' },
    { ...check, name: 'bad:alt' }, { ...check, name: 'pic.bmp' }, { ...check, directory: 'D:relative' },
    { ...check, directory: '\\root-relative' }, { action: 'create', path: 'x.rpcb/..' }, { action: 'open', path: 'a.exe' }]) {
    assert.throws(() => resolveProjectPath(cwd, args))
  }
})

function mount(options = {}, preset = 'rededa-restricted') {
  let registry
  const live = new Map(), calls = [], working = { cwd }
  const ctx = {
    get: name => name === 'permissionPresets' ? { current: () => preset } : undefined,
    agents: { get: id => live.get(id) },
    tools: { include: value => { registry = value; return () => { registry = undefined } } },
    effect: apply => apply(),
    workingDirectory: { get: () => working.cwd },
  }
  const agent = { id: 'main', session: { id: 'main', header: {} } }
  live.set(agent.id, agent)
  registerProjectTool(ctx, {
    launch: async () => assert.fail('controller launched RedEDA'),
    reserve: async () => assert.fail('controller reserved a RedEDA window'),
    attach: async request => {
      calls.push(request)
      const identity = await rededaDesignIdentity(request.designPath)
      return { status: 'assigned', action: 'created', mode: 'child', workspaceId: identity.cwd,
        sessionId: identity.id, parentSessionId: request.agent.id, agentName: 'project-agent' }
    },
    ...options,
  })
  const definition = () => registry.get('rededa_project', agent)
  const execute = (args, current = agent, signal = new AbortController().signal) => definition().execute(args, { agent: current, signal })
  return { registry, agent, live, calls, working, execute }
}

test('only an autonomous development controller can request an isolated smoke board with just a netlist', async () => {
  const minLoop = loadBusinessActions({ includeDevelopment: true }).get('pcb-min-loop')
  const request = { action: minLoop.id, netlist: 'C:/input/power/netlist.txt' }
  const production = mount({}, 'rededa-autonomous')
  assert.equal(production.registry.get('rededa_project', production.agent).parameters.properties.netlist, undefined)
  assert.equal((await production.execute(request)).reason, 'invalid_path_or_arguments')
  const restricted = mount({ minLoop })
  assert.equal((await restricted.execute(request)).reason, 'autonomous_required')
  const development = mount({ minLoop }, 'rededa-autonomous')
  for (const args of [{ path: 'C:/keep.rpcb' }, { netlist: '../power.net' }, { netlist: 'C:/keep.rpcb' }, { task: 'overwrite' }]) {
    assert.equal((await development.execute({ ...request, ...args })).reason, 'invalid_path_or_arguments')
  }
  for (const f of [production, restricted, development]) assert.deepEqual(f.calls, [])
})

test('repeated smoke runs recognize a binary .txt by its header and keep separate empty output directories', async t => {
  const scenario = loadBusinessActions({ includeDevelopment: true }).get('pcb-min-loop')
  const root = await mkdtemp(join(tmpdir(), 'rededa-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const input = join(root, 'netlist.txt')
  const prepare = () => prepareMinLoop(input, scenario, new AbortController().signal, root)
  assert.equal((await prepare()).reason, 'netlist_unreadable')
  await writeFile(input, Buffer.from([0, 1, 2]))
  assert.equal((await prepare()).reason, 'netlist_format_unknown')
  assert.deepEqual(await readdir(root), ['netlist.txt'])
  await writeFile(input, 'REDEDA_MAGIC\x01\x00\x00\x00\x00*|')
  const [one, two] = await Promise.all([prepare(), prepare()])
  assert.notEqual(one.designPath, two.designPath)
  for (const run of [one, two]) {
    assert.equal(run.assignment.action, 'create')
    assert.equal(run.assignment.background, scenario.body)
    assert.ok(run.assignment.background.length <= 4000)
    assert.ok(run.assignment.objective.includes(input))
    assert.match(run.assignment.objective, /kNetlistV3Logic/u)
    const folder = join(run.designPath, '..', 'input')
    assert.deepEqual((await readdir(join(run.designPath, '..'))).sort(), ['export', 'input'])
    assert.deepEqual(await readdir(folder), ['netlist.txt'])
    assert.deepEqual(await readFile(join(folder,'netlist.txt')), await readFile(input))
    assert.ok(run.assignment.objective.includes(folder))
    const args = { source: 'kNetlistV3', netlist_path: folder, netlist_v3_type: 'kNetlistV3Logic' }
    const digest = run.assignment.netlistV3Sha256
    assert.match(digest, /^[a-f0-9]{64}$/u)
    assert.equal(await validLoopImport(run.designPath, args, digest), true)
    assert.equal(await validLoopImport(run.designPath, args, '0'.repeat(64)), false)
    for (const bad of [{ netlist_path: input }, { netlist_path: join(folder, 'netlist.txt') },
      { source: 'kNetlist' }, { netlist_v3_type: 'kNetlistV3System' }]) {
      assert.equal(await validLoopImport(run.designPath, { ...args, ...bad }, digest), false)
    }
    await writeFile(join(folder, 'other.net'), 'unrelated')
    assert.equal(await validLoopImport(run.designPath, args, digest), false)
    assert.deepEqual(await readdir(join(run.designPath, '..', 'export')), [])
  }
})

test('text netlists keep the original file and do not get V3 staging', async t => {
  const root = await mkdtemp(join(tmpdir(), 'rededa-text-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const input = join(root, 'third.net')
  await writeFile(input, 'text netlist')
  const run = await prepareMinLoop(input, { body: 'test' }, new AbortController().signal, root)
  assert.deepEqual(await readdir(join(run.designPath, '..')), ['export'])
  assert.ok(run.assignment.objective.includes(input))
})

test('only a genuine top-level controller can assign projects', async () => {
  const fixture = mount()
  const definition = fixture.registry.get('rededa_project', fixture.agent)
  assert.ok(definition)
  for (const fake of [{ id: fixture.agent.id, session: fixture.agent.session }, undefined,
    ...[{ id: `rededa-${'0'.repeat(64)}`, header: {} }, { id: 'delegated', header: { origin: 'subagent' } },
      { id: 'side', header: { origin: 'side' } }].map(({ id, header }) => {
      const agent = { id, session: { id, header } }
      fixture.live.set(id, agent)
      return agent
    })]) {
    assert.equal(fixture.registry.get('rededa_project', fake), undefined)
    assert.equal((await definition.execute(check, { agent: fake, signal: new AbortController().signal })).reason, 'not_controller')
  }
  assert.deepEqual(fixture.calls, [])
})

test('the controller records a complete assignment without reserving or launching RedEDA', async () => {
  const fixture = mount()
  const output = await fixture.execute({
    action: 'open', path: 'boards/power.rpcb', task: 'Inspect the power tree.', acceptance: 'Leave the design open.',
  })
  assert.equal(output.status, 'assigned')
  assert.equal(output.designPath, 'D:\\Root\\boards\\power.rpcb')
  assert.equal(fixture.calls.length, 1)
  assert.deepEqual(fixture.calls[0].assignment, {
    action: 'open',
    objective: 'Inspect the power tree.',
    acceptance: 'Leave the design open.',
  })
})

test('two requested boards receive distinct child assignments and partial failures are not retried', async () => {
  const fixture = mount()
  assert.equal((await fixture.execute({ action: 'create', names: ['a', 'A.rpcb'] })).reason, 'invalid_path_or_arguments')
  const assigned = await fixture.execute({ action: 'create', names: ['first', 'second'], task: 'Create both boards.' })
  assert.equal(assigned.status, 'assigned')
  assert.equal(fixture.calls.length, 2)
  assert.notEqual(assigned.projects[0].sessionId, assigned.projects[1].sessionId)
  assert.deepEqual(assigned.projects.map(project => project.designPath), ['D:\\Root\\first.rpcb', 'D:\\Root\\second.rpcb'])

  let count = 0
  const partial = mount({ attach: async request => {
    count += 1
    if (count === 2) return { status: 'unavailable', reason: 'parent_conflict' }
    const identity = await rededaDesignIdentity(request.designPath)
    return { status: 'assigned', action: 'created', mode: 'child', workspaceId: identity.cwd,
      sessionId: identity.id, parentSessionId: request.agent.id, agentName: 'project-agent' }
  } })
  const output = await partial.execute({ action: 'open', names: ['one', 'two'] })
  assert.equal(output.status, 'partial')
  assert.deepEqual(output.projects.map(project => project.status), ['assigned', 'unavailable'])
  assert.equal(count, 2)
})

test('native dispatch exposes assignment only on the root and the production bundle keeps the inspector on reduced profiles', async t => {
  const resolve = createRequire(new URL('../../packages/core/tools/package.json', import.meta.url)).resolve
  const load = name => import(pathToFileURL(resolve(name)).href)
  const { Context } = await load('@deepseek-ai/cordis')
  const { default: Projection } = await load('@deepseek-ai/dsh-session-projection')
  const { default: SystemPrompt } = await load('@deepseek-ai/dsh-system-prompt')
  const { default: Tools } = await load('@deepseek-ai/dsh-tools')
  const native = await load('@deepseek-ai/dsh-tool-registry-native')
  const { executeToolFixture } = await load('@deepseek-ai/dsh-tool-testkit')
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  const root = { id: 'controller', session: { id: 'controller', header: {} } }
  const designPath = 'D:/Root/integration.rpcb'
  const id = (await rededaDesignIdentity(designPath)).id
  const pcb = { id, session: { id, header: {} } }
  const live = new Map([[root.id, root], [pcb.id, pcb]])
  const calls = []
  ctx.provide('agents', { get: key => live.get(key) })
  ctx.provide('workingDirectory', { get: session => { assert.equal(session, root.session); return cwd } })
  await ctx.plugin(Projection)
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(Tools)
  await ctx.plugin(native)
  const mounted = ctx.plugin({ inject: ['tools', 'agents', 'workingDirectory'], apply(inner) {
    registerDesignTool(inner, () => assert.fail())
    registerProjectTool(inner, { attach: async request => {
      calls.push('attach')
      return { status: 'assigned', action: 'created', mode: 'child', workspaceId: 'D:/Root',
        sessionId: id, parentSessionId: request.agent.id, agentName: 'project-agent' }
    } })
  } })
  await mounted
  assert.deepEqual(ctx.tools.getAll(root).map(tool => tool.name), ['rededa_project'])
  assert.deepEqual(ctx.tools.getAll(pcb).map(tool => tool.name), ['pcb_current_design'])
  const raw = await executeToolFixture(ctx, { callId: 'fixture', name: 'rededa_project',
    arguments: { action: 'create', name: 'integration' }, agent: root, signal: new AbortController().signal })
  assert.equal(raw.isError, false)
  const value = JSON.parse(raw.content[0].text)
  assert.equal(value.status, 'assigned')
  assert.equal(value.sessionId, id)
  assert.deepEqual(calls, ['attach'])
  await mounted.dispose()

  const installed = ctx.plugin(plugin)
  await installed
  assert.equal(ctx.tools.get('rededa_project', root), undefined)
  assert.equal(ctx.tools.get('pcb_current_design', pcb).name, 'pcb_current_design')
  const domains = new Set()
  const stateTables = { controllers: new Map(), projects: new Map(), latest: new Map() }
  ctx.provide('storageDomain', { open: async spec => { domains.add(spec.name); return { table: name => ({
    get: key => stateTables[name].get(key), entries: () => stateTables[name].entries(), keys: () => stateTables[name].keys(),
    get size() { return stateTables[name].size }, put: async (key, value) => stateTables[name].set(key, value),
    delete: async key => stateTables[name].delete(key), deleteMany: async () => 0,
    update: async (key, change) => { const next = change(stateTables[name].get(key)); stateTables[name].set(key, next); return next },
  }), close: async () => { domains.delete(spec.name) } } } })
  ctx.provide('sandboxPolicy', { resolve: () => ({ mode: 'danger-full-access' }) })
  ctx.provide('userQuestions', { ask: async () => ({ answers: [] }) })
  for (const required of ['workspaceRegistry', 'sessionPersistence', 'sessions', 'subagents']) ctx.provide(required, {})
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(domains, new Set(['rededa_project_agents', 'rededa_capability_runs']))
  assert.equal(ctx.tools.get('rededa_project', root).name, 'rededa_project')
  assert.equal(ctx.tools.get('rededa_project_instance', root), undefined)
  await installed.dispose()
  assert.equal(domains.size, 0)
})
