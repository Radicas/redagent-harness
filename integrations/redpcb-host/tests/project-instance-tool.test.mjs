import assert from 'node:assert/strict'
import test from 'node:test'
import { executionId, rededaDesignIdentity } from '../identity.mjs'
import { registerProjectInstanceTool } from '../project-instance-tool.js'
import { createProjectState } from '../project-state.js'

const designPath = 'C:/Boards/power.rpcb'
const identity = await rededaDesignIdentity(designPath)
const controller = { id: 'controller', session: { id: 'controller', header: {} } }

function memoryDomain() {
  const tables = { controllers: new Map(), projects: new Map() }
  return { table: name => ({
    get: key => tables[name].get(key), entries: () => tables[name].entries(), keys: () => tables[name].keys(),
    get size() { return tables[name].size }, put: async (key, value) => tables[name].set(key, structuredClone(value)),
    delete: async key => tables[name].delete(key), deleteMany: async () => 0,
    update: async (key, change) => { const next = change(structuredClone(tables[name].get(key))); tables[name].set(key, structuredClone(next)); return next },
  }), close: async () => {} }
}

async function mount(options = {}) {
  let registry
  const childId = options.childId ?? identity.id
  const child = { id: childId, session: { id: childId,
    header: { origin: 'subagent', parentSession: controller.id, cwd: identity.cwd } } }
  const other = { id: `rededa-${'b'.repeat(64)}`, session: { id: `rededa-${'b'.repeat(64)}`,
    header: { origin: 'subagent', parentSession: controller.id, cwd: 'C:/Boards' } } }
  const live = new Map([[controller.id, controller], [child.id, child], [other.id, other]])
  const sequence = []
  const state = createProjectState(memoryDomain(), { now: (() => { let value = 1; return () => value++ })() })
  await state.assign({ projectId: child.id, childSessionId: child.id, controllerSessionId: controller.id,
    designPath, workspacePath: identity.cwd, assignment: { action: 'open', objective: 'Inspect the power tree.' } },
  { designId: identity.id, canSwitch: () => true })
  const settings = { workspace: identity.cwd, mode: 'danger-full-access' }
  const file = options.file ?? { isFile: () => true, size: 1 }
  const ctx = {
    agents: { get: id => live.get(id) },
    tools: { include: value => { registry = value; return () => { registry = undefined } } },
    effect: apply => apply(),
    workingDirectory: { get: () => settings.workspace },
    sandboxPolicy: { resolve: () => ({ mode: settings.mode }) },
  }
  registerProjectInstanceTool(ctx, {
    projectState: state,
    isManagedChild: agent => agent === child,
    platform: options.platform ?? 'win32',
    statPath: options.statPath ?? (async () => ({ isDirectory: () => true })),
    lstatPath: options.lstatPath ?? (async () => file),
    matchesWorkspace: options.matchesWorkspace,
    reserve: options.reserve ?? (async projectId => { assert.equal(projectId, child.id); sequence.push('reserve'); return async () => sequence.push('release') }),
    launch: options.launch ?? (async request => { sequence.push('launch'); return { status: 'ready', designPath: request.designPath } }),
    awaitBinding: options.awaitBinding ?? (async projectId => { assert.equal(projectId, child.id); sequence.push('binding'); return true }),
  })
  const definition = () => registry.get('rededa_project_instance', child)
  const execute = (args = { action: 'open', path: designPath }, agent = child, signal = new AbortController().signal) =>
    definition().execute(args, { agent, signal })
  return { registry, child, other, live, sequence, state, settings, execute }
}

test('a routed child reserves the physical board and binds its own session, never a different design', async () => {
  const childId = executionId(identity.id, controller.id)
  const f = await mount({ childId, reserve: async key => { assert.equal(key, identity.id); return async () => {} } })
  assert.equal((await f.execute({ action: 'open', path: 'C:/Boards/wrong.rpcb' })).reason, 'design_identity_mismatch')
  assert.equal((await f.execute()).status, 'ready')
  assert.deepEqual(f.sequence, ['launch', 'binding'])
  const foreign = await mount({ childId: executionId(identity.id, 'unrelated') })
  assert.equal((await foreign.execute()).reason, 'design_identity_mismatch')
  assert.deepEqual(foreign.sequence, [])
})

test('instance launch captures the verified project route, not model input', async () => {
  const childId = executionId(identity.id, controller.id)
  let route
  const f = await mount({ childId, reserve: async () => async () => {}, launch: async request => {
    route = request.engineerRoute
    assert.equal(route.isCurrent(), true)
    return { status: 'ready', designPath }
  } })
  assert.equal((await f.execute({ action: 'open', path: designPath, engineerRoute: {} })).reason, 'invalid_request')
  assert.equal((await f.execute()).status, 'ready')
  assert.equal(route.controllerId, controller.id)
  assert.equal(route.childId, childId)
  assert.equal(route.designId, identity.id)
  assert.equal(route.isCurrent(), false)
})

test('the launch definition belongs only to the exact managed project child', async () => {
  const fixture = await mount()
  const definition = fixture.registry.get('rededa_project_instance', fixture.child)
  assert.ok(definition)
  assert.equal(fixture.registry.get('rededa_project_instance', controller), undefined)
  assert.equal(fixture.registry.get('rededa_project_instance', fixture.other), undefined)
  assert.equal((await definition.execute({ action: 'open', path: designPath }, { agent: controller, signal: new AbortController().signal })).reason, 'not_project_agent')
  assert.equal((await definition.execute({ action: 'open', path: designPath }, { agent: fixture.other, signal: new AbortController().signal })).reason, 'not_project_agent')
  assert.deepEqual(fixture.sequence, [])
})

test('identity, workspace, platform, assignment, and sandbox checks run before native work', async () => {
  const wrongDesign = await mount()
  assert.equal((await wrongDesign.execute({ action: 'open', path: 'C:/Boards/other.rpcb' })).reason, 'design_identity_mismatch')
  assert.deepEqual(wrongDesign.sequence, [])

  const wrongWorkspace = await mount()
  wrongWorkspace.settings.workspace = 'C:/Elsewhere'
  assert.equal((await wrongWorkspace.execute()).reason, 'workspace_mismatch')
  assert.deepEqual(wrongWorkspace.sequence, [])

  const virtualWorkspace = await mount({ matchesWorkspace: () => true })
  virtualWorkspace.settings.workspace = 'C:/Snapshot-Runtime'
  assert.equal((await virtualWorkspace.execute()).status, 'ready')

  const unsupported = await mount({ platform: 'linux' })
  assert.equal((await unsupported.execute()).reason, 'unsupported_platform')
  assert.deepEqual(unsupported.sequence, [])

  const restricted = await mount()
  restricted.settings.mode = 'workspace-write'
  assert.equal((await restricted.execute()).reason, 'permission_required')
  assert.deepEqual(restricted.sequence, [])

  const wrongAction = await mount()
  assert.equal((await wrongAction.execute({ action: 'create', path: designPath })).reason, 'assignment_mismatch')
  assert.deepEqual(wrongAction.sequence, [])
})

test('the owning child reserves, launches, verifies, waits for binding, and records ready', async () => {
  const fixture = await mount()
  const output = await fixture.execute()
  assert.deepEqual(output, { status: 'ready', projectId: fixture.child.id, designPath, instancePhase: 'ready' })
  assert.deepEqual(fixture.sequence, ['reserve', 'launch', 'binding', 'release'])
  assert.equal(fixture.state.status(fixture.child.id).taskPhase, 'working')
  assert.equal(fixture.state.status(fixture.child.id).instancePhase, 'ready')
})

test('known failures are structured and an unknown launch outcome cannot be retried', async () => {
  const known = await mount({ launch: async () => ({ status: 'unavailable', reason: 'home_not_ready' }) })
  const unavailable = await known.execute()
  assert.equal(unavailable.reason, 'home_not_ready')
  assert.equal(known.state.status(known.child.id).instancePhase, 'failed')
  assert.equal(known.state.status(known.child.id).failureCode, 'HOME_NOT_READY')

  let launches = 0
  const unknown = await mount({ launch: async () => { launches += 1; throw new Error('connection lost after spawn') } })
  assert.equal((await unknown.execute()).reason, 'outcome_unknown')
  assert.equal(unknown.state.status(unknown.child.id).instancePhase, 'unknown')
  assert.equal(unknown.state.status(unknown.child.id).failureCode, 'OUTCOME_UNKNOWN')
  assert.equal((await unknown.execute()).reason, 'outcome_unknown')
  assert.equal(launches, 1)
})

test('restored launching state becomes unknown, while binding recovery never launches again', async () => {
  const uncertain = await mount()
  await uncertain.state.setInstance(uncertain.child.id, { phase: 'launching' })
  assert.equal((await uncertain.execute()).reason, 'outcome_unknown')
  assert.equal(uncertain.state.status(uncertain.child.id).instancePhase, 'unknown')
  assert.deepEqual(uncertain.sequence, [])

  let launches = 0
  const binding = await mount({ launch: async request => { launches += 1; return { status: 'ready', designPath: request.designPath } } })
  await binding.state.setInstance(binding.child.id, { phase: 'binding' })
  assert.equal((await binding.execute()).status, 'ready')
  assert.equal(launches, 0)
  assert.deepEqual(binding.sequence, ['binding'])
  assert.equal(binding.state.status(binding.child.id).taskPhase, 'working')
  assert.equal(binding.state.status(binding.child.id).instancePhase, 'ready')
})

test('an interrupted binding wait records a retryable binding failure without relaunching', async () => {
  let launches = 0
  let bindingCalls = 0
  const fixture = await mount({
    launch: async request => { launches += 1; return { status: 'ready', designPath: request.designPath } },
    awaitBinding: async () => { bindingCalls += 1; throw new Error('binding transport interrupted') },
  })
  assert.equal((await fixture.execute()).reason, 'binding_unavailable')
  assert.equal(fixture.state.status(fixture.child.id).instancePhase, 'failed')
  assert.equal(fixture.state.status(fixture.child.id).failureCode, 'BINDING_NOT_READY')
  assert.equal((await fixture.execute()).reason, 'binding_unavailable')
  assert.equal(launches, 1)
  assert.equal(bindingCalls, 2)
})

test('an already open board recovers a failed binding without another launch or reservation', async () => {
  const f = await mount()
  await f.state.setInstance(f.child.id, { phase: 'failed', failureCode: 'BINDING_NOT_READY' })
  assert.equal((await f.execute()).status, 'ready')
  assert.deepEqual(f.sequence, ['binding'])
  assert.deepEqual(f.state.project(f.child.id).instance, { phase: 'ready' })
})
