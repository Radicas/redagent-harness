import test from 'node:test'
import assert from 'node:assert/strict'
import { attachProject, isAssignedProjectChild, isProjectChild, isVerifiedProjectChild, registerProjectTaskLifecycle, registerProjectPromptRecovery } from '../project-agent.js'
import { rededaDesignIdentity } from '../identity.mjs'
import { createProjectState } from '../project-state.js'

const designPath = 'C:/board/5.rpcb'
const { id } = await rededaDesignIdentity(designPath)
const assignment = {
  action: 'open',
  originalRequest: 'Open the board and inspect its power tree.',
  objective: 'Inspect the power tree.',
  background: 'Keep the existing placement.',
  acceptance: 'Leave the verified design open.',
}

function fixture() {
  const root = { id: 'control', session: { id: 'control', header: { cwd: 'C:/RedEDA' } } }
  const other = { id: 'other', session: { id: 'other', header: {} } }
  const byId = new Map([[root.id, root], [other.id, other]])
  const headers = new Map(), catalog = [], attachments = [], starts = [], assignments = [], sequence = []
  let descriptor
  const projectState = {
    async assign(value) { sequence.push('assign'); assignments.push(value); return value },
    async setTaskPhase() {},
    async setInstance() {},
  }
  const ctx = {
    agents: { get: childId => byId.get(childId) }, sessions: { get: childId => byId.get(childId)?.session },
    sessionPersistence: { stat: async childId => headers.get(childId) },
    workspaceRegistry: { archivedSessionIds: [], create: async path => ({ id: path, async attachSession(childId) {
      assert.equal(headers.get(childId).header.cwd, path)
      attachments.push(childId)
    } }) },
    sessionProjections: { snapshot: session => ({ values: session === root.session ? { subagentCatalog: catalog } : { subagent: descriptor } }) },
    subagents: { resolveMaxDepth: () => 1, rootOf: () => root, sendMessage: async (parent, childId, content) => {
      assert.equal(parent, root)
      assert.equal(childId, id)
      assert.match(content[0].text, /rededa_project_instance/u)
      assert.match(content[0].text, /rededa_ask_user/u)
      sequence.push('send')
      return 'message-one'
    }, startActivation: async spec => {
      sequence.push('start')
      starts.push(spec)
      const child = { id: spec.childId, session: { id: spec.childId, isOwnSeq: seq => seq === 1,
        header: { origin: 'subagent', delegationDepth: 1, isSeeded: false, parentSession: spec.parent.id,
          cwd: spec.workspaceFromCwd ? spec.cwd : spec.parent.session.header.cwd } } }
      byId.set(child.id, child)
      headers.set(child.id, { header: child.session.header })
      catalog.push({ id: child.id, mode: 'continuable', name: spec.name, label: spec.label })
      descriptor = { mode: 'continuable', label: spec.label, seq: 1 }
      return { childId: child.id, result: Promise.resolve() }
    } },
  }
  const attach = (agent = root) => attachProject({
    ctx, agent, designPath, signal: new AbortController().signal, assignment, projectState,
  })
  return { ctx, root, other, starts, attachments, headers, catalog, byId, assignments, sequence, attach }
}

test('owner prompts resume only the recorded controller and recheck the project catalog', async () => {
  const f = fixture()
  await f.attach()
  const signal = new AbortController().signal
  let prepare
  const resolved = []
  f.ctx.on = (name, listener) => { assert.equal(name, 'subagent/prepare-owner-prompt'); prepare = listener }
  f.ctx.sessionController = { async resolveAgent(parent) { resolved.push(parent); return { agent: f.root } } }
  registerProjectPromptRecovery(f.ctx, { project: key => key === id ? f.assignments[0] : undefined })
  await prepare(id, signal)
  f.byId.delete(f.root.id)
  await prepare('unrelated', signal)
  f.ctx.workspaceRegistry.archivedSessionIds.push(id)
  await prepare(id, signal)
  assert.deepEqual(resolved, [])
  f.ctx.workspaceRegistry.archivedSessionIds.pop()
  await prepare(id, signal)
  assert.deepEqual(resolved, [f.root.id])
  f.catalog.length = 0
  await assert.rejects(prepare(id, signal), /归属/)
})

test('fresh assignment is durable before activation and tells the child to launch and start work', async () => {
  const f = fixture()
  const first = await f.attach()
  assert.equal(first.status, 'assigned')
  assert.equal(first.sessionId, id)
  assert.equal(first.action, 'created')
  assert.equal(first.parentSessionId, f.root.id)
  assert.equal(first.workspaceId, 'C:/board')
  assert.deepEqual(f.attachments, [id])
  assert.deepEqual(f.sequence, ['assign', 'start'])
  assert.deepEqual(f.assignments, [{
    projectId: id,
    childSessionId: id,
    controllerSessionId: f.root.id,
    designPath,
    workspacePath: 'C:/board',
    assignment,
  }])
  const handoff = f.starts[0].prompt[0].text
  assert.match(handoff, /rededa_project_instance/u)
  assert.match(handoff, /rededa_ask_user/u)
  assert.match(handoff, /Open the board and inspect its power tree\./u)
  assert.doesNotMatch(handoff, /wait for the user|wait idle/iu)
  assert.equal(f.starts[0].childId, id)
  assert.equal(f.starts[0].name, first.agentName)
  assert.equal(f.starts[0].provider, 'spawn')
  const child = f.byId.get(id)
  assert.equal(isProjectChild(f.ctx, child), true)
  const projectState = {
    project: value => value === child.id ? { projectId: child.id, childSessionId: child.id, controllerSessionId: f.root.id } : undefined,
    isOwnershipVerified: () => false,
  }
  assert.equal(isAssignedProjectChild(f.ctx, projectState, child), true)
  assert.equal(isVerifiedProjectChild(f.ctx, projectState, child), false)
  projectState.isOwnershipVerified = value => value === child.id
  assert.equal(isVerifiedProjectChild(f.ctx, projectState, child), true)
  f.catalog.length = 0
  assert.equal(isProjectChild(f.ctx, child), false)
  assert.equal(isAssignedProjectChild(f.ctx, projectState, child), true)
  assert.equal(isProjectChild(f.ctx, { ...child }), false)
})

test('project task lifecycle records completed, interrupted, and failed terminal runs', async () => {
  const listeners = new Map()
  const phases = []
  const projectState = {
    project: projectId => projectId === id ? { projectId: id, controllerSessionId: 'control' } : undefined,
    async setTaskPhase(projectId, phase) { phases.push({ projectId, phase }) },
  }
  registerProjectTaskLifecycle({ on(name, callback) {
    listeners.set(name, callback)
    return () => {}
  } }, projectState)
  await listeners.get('subagent/start')({ id, parentSessionId: 'control' })
  await listeners.get('subagent/end')({ id, parentSessionId: 'control', stopReason: 'completed' })
  await listeners.get('subagent/end')({ id, parentSessionId: 'control', stopReason: 'aborted' })
  await listeners.get('subagent/end')({ id, parentSessionId: 'control', stopReason: 'max-tokens' })
  await listeners.get('subagent/end')({ id, parentSessionId: 'other', stopReason: 'completed' })
  assert.deepEqual(phases, [
    { projectId: id, phase: 'working' },
    { projectId: id, phase: 'completed' },
    { projectId: id, phase: 'interrupted' },
    { projectId: id, phase: 'failed' },
  ])
})

test('a resident engineer cannot be replaced by another controller', async () => {
  const f = fixture()
  await f.attach()
  assert.equal((await f.attach(f.other)).reason, 'project_busy')
  f.byId.delete(id)
  const restored = await f.attach()
  assert.equal(restored.action, 'restored')
  assert.equal(restored.messageId, 'message-one')
  assert.equal(f.starts.length, 1)
  assert.equal(f.assignments.length, 2)
  assert.deepEqual(f.sequence, ['assign', 'start', 'assign', 'send'])
  f.catalog.length = 0
  assert.equal((await f.attach()).reason, 'identity_conflict')
})

test('a new controller schedules two cold designs through isolated children and restores its own address', async () => {
  const f = fixture()
  const old = await f.attach()
  f.byId.delete(old.sessionId)
  f.byId.delete(f.root.id)
  const secondPath = 'C:/board/6.rpcb'
  const second = await rededaDesignIdentity(secondPath)
  f.headers.set(second.id, { header: { ...f.headers.get(id).header, parentSession: 'another-root' } })
  const catalog = []
  const routes = []
  const records = new Map()
  const state = createProjectState({ table: () => ({
    entries: () => records.entries(), get: key => records.get(key),
    put: async (key, value) => records.set(key, value),
    update: async (key, change) => records.set(key, change(records.get(key))),
  }) })
  const originalCatalog = [...f.catalog]
  f.ctx.sessionProjections.snapshot = session => ({ values: { subagentCatalog: session === f.root.session ? originalCatalog : catalog } })
  const start = f.ctx.subagents.startActivation
  f.ctx.subagents.startActivation = async spec => {
    assert.equal(spec.parent, f.other)
    assert.equal(spec.delivery, 'parent')
    const activation = await start(spec)
    catalog.push(f.catalog.at(-1))
    return activation
  }
  const sent = []
  f.ctx.subagents.sendMessage = async (parent, childId) => { sent.push([parent.id, childId]); return 'accepted' }
  const dispatch = (path, locked = () => false) => attachProject({ ctx: f.ctx, agent: f.other, designPath: path,
    signal: new AbortController().signal, assignment, projectState: state, locked, publishRoute: async route => routes.push(route) })
  assert.equal((await dispatch(designPath, key => key === id)).reason, 'pending_capability')
  assert.equal(f.starts.length, 1)
  const a = await dispatch(designPath)
  const b = await dispatch(secondPath)
  assert.equal(a.status, 'assigned')
  assert.equal(b.status, 'assigned')
  assert.equal(a.designId, id)
  assert.equal(b.designId, second.id)
  assert.notEqual(a.sessionId, old.sessionId)
  assert.notEqual(a.sessionId, b.sessionId)
  assert.equal(f.headers.get(id).header.parentSession, f.root.id)
  assert.deepEqual(routes.map(r => r.designId), [id, second.id])
  assert.equal(routes[0].childId, a.sessionId)
  f.byId.delete(a.sessionId)
  await state.setTaskPhase(a.sessionId, 'completed')
  const restored = await dispatch(designPath)
  assert.equal(restored.action, 'restored')
  assert.deepEqual(sent, [[f.other.id, a.sessionId]])
  assert.equal(f.starts.length, 3)
  await state.setTaskPhase(a.sessionId, 'completed')
  const warning = await attachProject({ ctx: f.ctx, agent: f.other, designPath, signal: new AbortController().signal,
    assignment, projectState: state, publishRoute: async () => { throw Error('write failed') } })
  assert.equal(warning.status, 'assigned')
  assert.equal(warning.warning, 'companion_route_unavailable')
  assert.equal(sent.length, 2)
  await state.setTaskPhase(a.sessionId, 'completed')
  f.byId.set(f.root.id, f.root)
  const returned = await attachProject({ ctx: f.ctx, agent: f.root, designPath, signal: new AbortController().signal,
    assignment, projectState: state, publishRoute: async route => routes.push(route) })
  assert.equal(returned.sessionId, old.sessionId)
  assert.deepEqual(sent.at(-1), [f.root.id, old.sessionId])
  assert.equal(state.project(a.sessionId), undefined)
  assert.deepEqual(state.list(f.other.id).map(p => p.childSessionId), [b.sessionId])
  assert.equal(routes.at(-1).childId, old.sessionId)
})

test('legacy ordinary sessions require explicit migration and are never adopted', async () => {
  const f = fixture()
  f.headers.set(id, { header: { cwd: 'c:\\BOARD' } })
  assert.equal((await f.attach()).reason, 'legacy_session_requires_migration')
  f.headers.set(id, { header: { cwd: 'D:/elsewhere' } })
  assert.equal((await f.attach()).reason, 'directory_conflict')
  f.headers.set(id, { header: { origin: 'side', cwd: 'C:/board' } })
  assert.equal((await f.attach()).reason, 'identity_conflict')
  f.ctx.workspaceRegistry.archivedSessionIds.push(id)
  assert.equal((await f.attach()).reason, 'archived')
  assert.equal(f.starts.length, 0)
  assert.equal(f.assignments.length, 0)
})
