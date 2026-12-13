import test from 'node:test'
import assert from 'node:assert/strict'
import { attachProject, isAssignedProjectChild, isProjectChild, isVerifiedProjectChild, registerProjectTaskLifecycle } from '../project-agent.js'
import { rededaDesignIdentity } from '../identity.mjs'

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

test('only the original controller can resume the durable project child', async () => {
  const f = fixture()
  await f.attach()
  assert.equal((await f.attach(f.other)).reason, 'parent_conflict')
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
