import test from 'node:test'
import assert from 'node:assert/strict'
import { attachProject, isProjectChild } from '../project-agent.js'
import { rededaDesignIdentity } from '../identity.mjs'

const path = 'C:/board/5.rpcb'
const { id } = await rededaDesignIdentity(path)

function fixture() {
  const root = { id: 'control', session: { id: 'control', header: {} } }
  const other = { id: 'other', session: { id: 'other', header: {} } }
  const byId = new Map([[root.id, root], [other.id, other]])
  const headers = new Map(), catalog = [], attachments = [], starts = []
  let descriptor
  const ctx = {
    agents: { get: id => byId.get(id) }, sessions: { get: id => byId.get(id)?.session },
    sessionPersistence: { stat: async id => headers.get(id) },
    workspaceRegistry: { archivedSessionIds: [], create: async path => ({ id: path, attachSession: async id => attachments.push(id) }) },
    sessionProjections: { snapshot: session => ({ values: session === root.session ? { subagentCatalog: catalog } : { subagent: descriptor } }) },
    subagents: { resolveMaxDepth: () => 1, rootOf: () => root, startActivation: async spec => {
      starts.push(spec)
      const child = { id: spec.childId, session: { id: spec.childId, isOwnSeq: seq => seq === 1,
        header: { origin: 'subagent', delegationDepth: 1, isSeeded: false, parentSession: spec.parent.id, cwd: spec.cwd } } }
      byId.set(child.id, child)
      headers.set(child.id, { header: child.session.header })
      catalog.push({ id: child.id, mode: 'continuable', name: spec.name, label: spec.label })
      descriptor = { mode: 'continuable', label: spec.label, seq: 1 }
      return { childId: child.id, result: Promise.resolve() }
    } },
  }
  const attach = (agent = root) => attachProject({ ctx, agent, designPath: path, signal: new AbortController().signal })
  return { ctx, root, other, starts, attachments, headers, catalog, byId, attach }
}

test('fresh handoff records exactly one child, with a parent-message target matching its side window', async () => {
  const f = fixture()
  const first = await f.attach()
  assert.equal(first.sessionId, id)
  assert.equal(first.action, 'created')
  assert.equal(first.parentSessionId, f.root.id)
  assert.equal(first.workspaceId, 'C:/board')
  assert.equal(f.starts[0].childId, id)
  assert.equal(f.starts[0].name, first.agentName)
  assert.equal(f.starts[0].provider, 'spawn')
  const child = f.byId.get(id)
  assert.equal(isProjectChild(f.ctx, child), true)
  assert.equal(isProjectChild(f.ctx, { ...child }), false)
  assert.equal((await f.attach(f.other)).reason, 'parent_conflict')
  f.byId.delete(id)
  assert.equal((await f.attach()).action, 'restored')
  assert.equal(f.starts.length, 1)
  f.catalog.length = 0
  assert.equal((await f.attach()).reason, 'identity_conflict')
  f.byId.set(id, child)
  assert.equal(isProjectChild(f.ctx, child), false)
})

test('legacy ordinary session is reused without reparenting; a bad cwd, archive, or side origin is never adopted', async () => {
  const f = fixture()
  f.headers.set(id, {header:{ cwd: 'c:\\BOARD' }})
  assert.equal((await f.attach()).mode, 'legacy')
  f.headers.set(id, {header:{ cwd:'D:/elsewhere' }})
  assert.equal((await f.attach()).reason, 'directory_conflict')
  f.headers.set(id, {header:{ origin:'side', cwd:'C:/board' }})
  assert.equal((await f.attach()).reason, 'identity_conflict')
  f.ctx.workspaceRegistry.archivedSessionIds.push(id)
  assert.equal((await f.attach()).reason, 'archived')
  assert.equal(f.starts.length, 0)
})
