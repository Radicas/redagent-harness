import assert from 'node:assert/strict'
import test from 'node:test'
import { registerBusinessPolicy } from '../business-policy.js'

test('direct project prompts keep reports local until delegation joins the activation', () => {
  const id = `rededa-${'a'.repeat(64)}`
  const agent = { id, session: { id, header: { origin: 'subagent' } } }
  const listeners = new Map()
  let guard
  registerBusinessPolicy({ agents: new Map([[id, agent]]), on: (key, fn) => listeners.set(key, fn),
    tools: { guard: fn => { guard = fn } } }, { isManagedChild: child => child === agent })
  const route = listeners.get('subagent/input-route')
  const report = (message = '【进度】开始检查') => guard({ agent, name: 'send_message', arguments: { agent: 'lead', message } })
  assert.equal(route({ id }, true), undefined)
  assert.equal(report(), undefined)
  assert.equal(route(agent, true), 'local')
  assert.match(report(), /当前工程会话/u)
  const { summarize } = route(agent, false)
  assert.equal(summarize('摘要：模拟未找到 R17，已停写。\n完整证据'), '摘要：模拟未找到 R17，已停写。')
  assert.match(summarize('没有摘要\n内部数据'), /待核对/u)
  assert.match(summarize(`摘要：${'长'.repeat(240)}`), /待核对/u)
  assert.match(report('已完成'), /最终答复/u)
  for (const label of ['进度', '求助', '确认', '异常']) assert.equal(report(`【${label}】需要协调`), undefined)
  assert.equal(route(agent, true), 'local')
  assert.match(report(), /当前工程会话/u)
})
