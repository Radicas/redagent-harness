import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { approveOnce } from '../approval.js'

const resolve = createRequire(new URL('../../../packages/core/tools/package.json', import.meta.url)).resolve
const load = name => import(pathToFileURL(resolve(name)).href)
test('the business decision is audited per invocation by the real approval service', async t => {
  const { Context } = await load('@deepseek-ai/cordis')
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  for (const name of ['session', 'session-projection', 'user-approval']) await ctx.plugin((await load(`@deepseek-ai/dsh-${name}`)).default)
  ctx.provide('permissionPresets',{current:()=> 'rededa-restricted'})
  const session = ctx.sessions.create()
  session.append('turn/start', { turn: 1 })
  const agent = { session }
  const exec = { agent, callId: 'draw-one', signal: new AbortController().signal }
  assert.equal(await approveOnce(ctx, exec, 'draw', 'demo 60×40'), false)
  ctx.on('approval/request', async req => req.agent === agent && req.reason === 'demo 60×40' ? 'allowed-once' : 'rejected')
  assert.equal(await approveOnce(ctx, exec, 'draw', 'demo 60×40'), true)
  assert.equal(await approveOnce(ctx, { ...exec, callId: 'draw-two' }, 'draw', 'other 60×40'), false)
  assert.deepEqual(session.snapshotEvents().filter(e => e.type === 'approval/decided').map(e => e.data.outcome), ['unavailable', 'allowed-once', 'rejected'])
})

test('Only RedEDA autonomy stands in for the per-call confirmation on the session the user drives, never on a delegated child', async t => {
  const { Context } = await load('@deepseek-ai/cordis')
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  for (const name of ['session', 'session-projection', 'user-approval']) await ctx.plugin((await load(`@deepseek-ai/dsh-${name}`)).default)
  let mode = 'danger-full-access'
  ctx.provide('permissionPresets',{current:()=>mode})
  let asked = 0
  ctx.on('approval/request', async () => { asked += 1; return 'rejected' })
  const signal = new AbortController().signal
  const root = ctx.sessions.create('root-session', { meta: { cwd: 'C:\\RedEDA' } })
  root.append('turn/start', { turn: 1 })
  root.append('approval/policy', { policy: 'never' })
  assert.equal(await approveOnce(ctx,{agent:{session:root},signal},'rededa_project','demo'),false)
  mode='rededa-autonomous'
  assert.equal(await approveOnce(ctx, { agent: { session: root }, callId: 'open-one', signal }, 'rededa_project', 'demo'), true)
  assert.equal(asked, 0)
  const child = ctx.sessions.create('child-session', { meta: { cwd: 'C:\\RedEDA', origin: 'subagent', parentSession: 'root-session' } })
  child.append('turn/start', { turn: 1 })
  child.append('approval/policy', { policy: 'never', source: 'delegation' })
  assert.equal(await approveOnce(ctx, { agent: { session: child }, callId: 'draw-one', signal }, 'mcp__pcb__design_draw_rectangle_create_v1', 'child write'), false)
  assert.equal(asked, 0)
  assert.deepEqual(child.snapshotEvents().filter(e => e.type === 'approval/decided').map(e => e.data.outcome), [])
})
