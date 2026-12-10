import assert from 'node:assert/strict'
import test from 'node:test'
import { waitForBinding } from '../binding.js'

test('waitForBinding resolves once verified, times out otherwise, and rejects on abort', async () => {
  let status = 'ready'
  const bindings = { ensure() {}, describe: () => ({ status }) }
  assert.equal(await waitForBinding(bindings, 'id', undefined, 100, 5), true)
  status = 'unavailable'
  assert.equal(await waitForBinding(bindings, 'id', undefined, 30, 5), false)
  status = 'connecting'
  setTimeout(() => { status = 'ready' }, 20)
  assert.equal(await waitForBinding(bindings, 'id', undefined, 500, 5), true)
  status = 'unavailable'
  const ac = new AbortController()
  const pending = waitForBinding(bindings, 'id', ac.signal, 5000, 5)
  ac.abort()
  await assert.rejects(pending)
})