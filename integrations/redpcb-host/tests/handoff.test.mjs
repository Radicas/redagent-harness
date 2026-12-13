/** Run with `node --test integrations/redpcb-host/tests/handoff.test.mjs`. */
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { projectBrief, registerProjectTool } from '../project-tool.js'
import { projectHandoff } from '../project-agent.js'
import { rededaDesignIdentity } from '../identity.mjs'

test('the handoff carries the host facts and forbids repeating environment questions', () => {
  const text = projectHandoff({ designPath: 'C:/pcb/123.rpcb', cwd: 'C:/pcb' })
  assert.match(text, /Design: C:\/pcb\/123\.rpcb/u)
  assert.match(text, /Workspace: C:\/pcb/u)
  assert.match(text, /Do not ask the user for the design path, MCP server, port, or tool choices/u)
  assert.match(text, /Acknowledge readiness briefly/u)
  assert.doesNotMatch(text, /Task:/u)
  assert.doesNotMatch(text, /Acceptance:/u)

  const stated = projectHandoff({ designPath: 'C:/pcb/123.rpcb', cwd: 'C:/pcb', task: 'add a connector', acceptance: 'file saved' })
  assert.match(stated, /Task: add a connector/u)
  assert.match(stated, /Acceptance: file saved/u)
})

test('a business brief is trimmed plain text with a bounded length', () => {
  assert.equal(projectBrief(undefined), undefined)
  assert.equal(projectBrief('  route the diff pair  '), 'route the diff pair')
  assert.equal(projectBrief('line one\nline two'), 'line one\nline two')
  for (const value of ['', '   ', 42, `x${'\u0000'}`, 'y'.repeat(4001)]) assert.throws(() => projectBrief(value))
})

test('a stated task and acceptance reach the child handoff instead of becoming another question', { skip: process.platform !== 'win32' }, async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'rededa-handoff-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'board.rpcb')
  await writeFile(file, 'fixture')
  const { id } = await rededaDesignIdentity(file)
  let registry
  let attached
  const agent = { id: 'controller', session: { id: 'controller', header: {} } }
  const ctx = {
    get: name => name === 'permissionPresets' ? {current:()=> 'rededa-restricted'} : {request:async()=> 'allowed-once'},
    agents: { get: id => id === agent.id ? agent : undefined },
    tools: { include: provider => { registry = provider; return () => {} } },
    effect: callback => callback(),
    workingDirectory: { get: () => dir },
    sandboxPolicy: { resolve: () => ({ mode: 'danger-full-access' }) },
  }
  registerProjectTool(ctx, {
    reserve: async () => async () => {},
    launch: async request => ({ status: 'ready', designPath: request.designPath }),
    attach: async request => {
      attached = request
      return { status: 'ready', mode: 'child', workspaceId: 'workspace', sessionId: id, parentSessionId: agent.id }
    },
  })
  const tool = registry.get('rededa_project', agent)
  const result = await tool.execute({ action: 'open', name: 'board', task: 'route the diff pair', acceptance: 'merged nets verified' }, { agent, signal: new AbortController().signal })
  assert.equal(result.status, 'ready')
  assert.equal(attached.task, 'route the diff pair')
  assert.equal(attached.acceptance, 'merged nets verified')
  assert.equal(attached.designPath, file)
  assert.equal((await tool.execute({ action: 'open', name: 'board', task: '   ' }, { agent, signal: new AbortController().signal })).reason, 'invalid_path_or_arguments')
})
