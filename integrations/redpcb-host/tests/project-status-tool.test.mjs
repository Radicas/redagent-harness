import assert from 'node:assert/strict'
import test from 'node:test'
import { registerProjectStatusTool } from '../project-status-tool.js'

const id = character => `rededa-${character.repeat(64)}`
const name = projectId => `pcb-${projectId.slice(7, 31)}`
const label = projectId => `RedPCB project ${projectId}`

function root(id = 'controller') {
  return { id, session: { id, header: {} } }
}

test('controller status reports only owned operational state and flags stale or conflicting ownership', async () => {
  const controller = root()
  const staleRoot = root('controller')
  const runningChild = { id: id('a'), session: { id: id('a'), header: { origin: 'subagent', parentSession: controller.id } } }
  const agents = new Map([[controller.id, controller], [runningChild.id, runningChild]])
  const projects = [
    { projectId: id('a'), childSessionId: id('a'), controllerSessionId: controller.id, designPath: 'D:/Boards/a.rpcb',
      ownershipState: 'verified', taskPhase: 'working', instancePhase: 'ready', waitingForAnswer: false,
      taskText: 'SECRET TASK', pendingQuestion: { question: 'SECRET QUESTION' }, toolArguments: { secret: true }, transcript: 'SECRET TRANSCRIPT' },
    { projectId: id('b'), childSessionId: id('b'), controllerSessionId: controller.id, designPath: 'D:/Boards/b.rpcb',
      ownershipState: 'verified', taskPhase: 'waiting', instancePhase: 'failed', waitingForAnswer: true, failureCode: 'HOME_NOT_READY' },
    { projectId: id('c'), childSessionId: id('c'), controllerSessionId: controller.id, designPath: 'D:/Boards/c.rpcb',
      ownershipState: 'verified', taskPhase: 'assigned', instancePhase: 'not-started', waitingForAnswer: false },
  ]
  const catalog = [
    { id: id('a'), name: name(id('a')), mode: 'continuable', label: label(id('a')) },
    { id: id('d'), name: name(id('b')), mode: 'continuable', label: label(id('d')) },
  ]
  const bindingById = new Map([
    [id('a'), { status: 'ready', designPath: 'D:/Boards/a.rpcb', tools: ['SECRET_TOOL'], capabilities: [{ args: 'SECRET_ARGS' }] }],
    [id('b'), { status: 'unavailable', reason: 'mismatch', designPath: 'D:/Boards/other.rpcb' }],
  ])
  const calls = []
  let provider
  const ctx = {
    agents,
    tools: { include: value => { provider = value; return () => { provider = undefined } } },
    effect: apply => apply(),
  }
  const status = registerProjectStatusTool(ctx, {
    projectState: {
      mode: controllerId => { calls.push(['mode', controllerId]); return 'restricted' },
      list: controllerId => { calls.push(['list', controllerId]); return structuredClone(projects) },
      designIdOf: childId => childId === id('a') ? id('e') : childId,
    },
    bindings: { describe: projectId => bindingById.get(projectId) },
    projectCatalog: agent => agent === controller ? catalog : [],
  })
  assert.deepEqual(provider.getAll(controller).map(tool => tool.name), ['rededa_project_status'])
  assert.equal(provider.get('rededa_project_status', staleRoot), undefined)
  assert.equal(provider.get('rededa_project_status', runningChild), undefined)
  const result = await provider.get('rededa_project_status', controller).execute({}, { agent: controller })
  assert.deepEqual(result, {
    status: 'ok',
    interactionMode: 'restricted',
    projects: [
      { designId: id('e'), projectId: id('a'), childSessionId: id('a'), agentName: name(id('a')), designPath: 'D:/Boards/a.rpcb',
        agentLifecycle: 'running', ownershipState: 'verified', assignmentState: 'working', instanceState: 'ready',
        bindingState: 'ready', waitingForAnswer: false },
      { designId: id('b'), projectId: id('b'), childSessionId: id('b'), agentName: name(id('b')), designPath: 'D:/Boards/b.rpcb',
        agentLifecycle: 'inactive', ownershipState: 'conflict', assignmentState: 'waiting', instanceState: 'failed',
        bindingState: 'unavailable', waitingForAnswer: true, failureCode: 'HOME_NOT_READY', bindingFailureCode: 'mismatch' },
      { designId: id('c'), projectId: id('c'), childSessionId: id('c'), agentName: name(id('c')), designPath: 'D:/Boards/c.rpcb',
        agentLifecycle: 'inactive', ownershipState: 'stale', assignmentState: 'assigned', instanceState: 'not-started',
        bindingState: 'unbound', waitingForAnswer: false },
    ],
  })
  const encoded = JSON.stringify(result)
  for (const secret of ['SECRET TASK', 'SECRET QUESTION', 'SECRET_ARGS', 'SECRET_TOOL', 'SECRET TRANSCRIPT']) {
    assert.ok(!encoded.includes(secret), secret)
  }
  assert.deepEqual(calls, [['list', controller.id], ['mode', controller.id]])
  assert.equal(status.isDefinition(controller, provider.get('rededa_project_status', controller)), true)
  assert.equal(status.isDefinition(runningChild, provider.get('rededa_project_status', controller)), false)
})

test('status rejects arguments and does not repair unknown ownership', async () => {
  const controller = root()
  let provider
  let reads = 0
  const ctx = {
    agents: new Map([[controller.id, controller]]),
    tools: { include: value => { provider = value; return () => {} } },
    effect: apply => apply(),
  }
  registerProjectStatusTool(ctx, {
    projectState: { mode: () => 'autonomous', list: () => { reads += 1; return [] } },
    bindings: { describe: () => assert.fail('empty status must not probe a binding') },
    projectCatalog: () => [],
  })
  const tool = provider.get('rededa_project_status', controller)
  assert.deepEqual(await tool.execute({ launch: true }, { agent: controller }), { status: 'unavailable', reason: 'invalid_request' })
  assert.equal(reads, 0)
  assert.deepEqual(await tool.execute({}, { agent: controller }), { status: 'ok', interactionMode: 'autonomous', projects: [] })
  assert.equal(reads, 1)
})
