/** Run with `node --test integrations/redpcb-host/tests/handoff.test.mjs`. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { projectBrief, registerProjectTool } from '../project-tool.js'
import { projectHandoff } from '../project-agent.js'
import { rededaDesignIdentity } from '../identity.mjs'

test('the handoff carries host facts, requires child-owned launch, and starts the assignment', () => {
  const text = projectHandoff({ designPath: 'C:/pcb/123.rpcb', cwd: 'C:/pcb', assignment: { action: 'open' } })
  assert.match(text, /Design: C:\/pcb\/123\.rpcb/u)
  assert.match(text, /Workspace: C:\/pcb/u)
  assert.match(text, /rededa_project_instance/u)
  assert.match(text, /begin the assigned engineering work immediately/u)
  assert.match(text, /Do not ask the user for those values/u)
  assert.doesNotMatch(text, /wait for the user|wait idle/iu)
  assert.doesNotMatch(text, /Objective:/u)
  assert.doesNotMatch(text, /Acceptance:/u)

  const stated = projectHandoff({ designPath: 'C:/pcb/123.rpcb', cwd: 'C:/pcb', assignment: {
    action: 'create', objective: 'Add a connector.', background: 'Keep the current placement.',
    constraints: 'Do not rename existing nets.', acceptance: 'The file is saved.', unresolvedQuestions: ['Which footprint family?'],
  } })
  assert.match(stated, /Objective: Add a connector\./u)
  assert.match(stated, /Background: Keep the current placement\./u)
  assert.match(stated, /Constraints: Do not rename existing nets\./u)
  assert.match(stated, /Acceptance: The file is saved\./u)
  assert.match(stated, /Unresolved questions: Which footprint family\?/u)
})

test('a business brief is trimmed plain text with a bounded length', () => {
  assert.equal(projectBrief(undefined), undefined)
  assert.equal(projectBrief('  route the diff pair  '), 'route the diff pair')
  assert.equal(projectBrief('line one\nline two'), 'line one\nline two')
  for (const value of ['', '   ', 42, `x${'\u0000'}`, 'y'.repeat(4001)]) assert.throws(() => projectBrief(value))
})

test('the complete stated assignment reaches the child instead of becoming another controller question', async () => {
  const designPath = 'D:/Root/board.rpcb'
  const { id } = await rededaDesignIdentity(designPath)
  let registry
  let attached
  const agent = { id: 'controller', session: { id: 'controller', header: {} } }
  const ctx = {
    agents: { get: candidate => candidate === agent.id ? agent : undefined },
    tools: { include: provider => { registry = provider; return () => {} } },
    effect: callback => callback(),
    workingDirectory: { get: () => 'D:/Root' },
  }
  registerProjectTool(ctx, { attach: async request => {
    attached = request
    return { status: 'assigned', action: 'created', mode: 'child', workspaceId: 'D:/Root',
      sessionId: id, parentSessionId: agent.id, agentName: 'project-agent' }
  } })
  const tool = registry.get('rededa_project', agent)
  const result = await tool.execute({ action: 'open', name: 'board', task: 'route the diff pair',
    background: 'Use the existing placement.', constraints: 'Do not rename nets.',
    acceptance: 'merged nets verified', unresolvedQuestions: ['Which impedance target?'] },
  { agent, signal: new AbortController().signal })
  assert.equal(result.status, 'assigned')
  assert.deepEqual(attached.assignment, {
    action: 'open', objective: 'route the diff pair', background: 'Use the existing placement.',
    constraints: 'Do not rename nets.', acceptance: 'merged nets verified', unresolvedQuestions: ['Which impedance target?'],
  })
  assert.equal(attached.designPath, 'D:\\Root\\board.rpcb')
  assert.equal((await tool.execute({ action: 'open', name: 'board', task: '   ' },
    { agent, signal: new AbortController().signal })).reason, 'invalid_path_or_arguments')
})


test('circuit analysis dispatch opens the stated board with a durable read-only scenario', async () => {
  let registry, attached
  const agent = { id: 'controller', session: { id: 'controller', header: {} } }
  const ctx = { agents: { get: id => id === agent.id ? agent : undefined },
    tools: { include: value => { registry = value; return () => {} } },
    effect: callback => callback(), workingDirectory: { get: () => 'D:/Root' } }
  registerProjectTool(ctx, { attach: async request => {
    attached = request
    return { status: 'assigned', mode: 'child', workspaceId: 'board', sessionId: 'child', parentSessionId: agent.id }
  } })
  const tool = registry.get('rededa_project', agent)
  assert.ok(tool.parameters.properties.action.enum.includes('circuit-evidence'))
  const result = await tool.execute({ action: 'circuit-evidence', name: 'board', task: 'Analyze U6.' },
    { agent, signal: new AbortController().signal })
  assert.equal(result.status, 'assigned')
  assert.equal(attached.designPath, 'D:\\Root\\board.rpcb')
  assert.deepEqual(attached.assignment, { action: 'open', scenario: 'circuit-evidence', objective: 'Analyze U6.' })
  const handoff = projectHandoff({ designPath: attached.designPath, cwd: 'D:/Root', assignment: attached.assignment })
  assert.match(handoff, /rededa_submit_circuit_report/)
})
