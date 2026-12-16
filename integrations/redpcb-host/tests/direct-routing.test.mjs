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
  const report = () => guard({ agent, name: 'send_message', arguments: { agent: 'lead' } })
  assert.equal(route({ id }, true), undefined)
  assert.equal(report(), undefined)
  assert.equal(route(agent, true), 'local')
  assert.match(report(), /当前工程会话/u)
  assert.equal(route(agent, false), undefined)
  assert.equal(report(), undefined)
})
