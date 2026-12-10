import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import net from 'node:net'
import test from 'node:test'
import { pcbAdapter } from '../adapters/pcb.js'

async function editor(t) {
  const requests = []
  const sockets = new Set()
  const waiting = Promise.withResolvers()
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const { id, method, params } = JSON.parse(Buffer.concat(chunks))
    sockets.add(req.socket)
    const name = params?.name ?? method
    requests.push(name)
    if (method === 'notifications/initialized') return res.writeHead(202).end()
    const result = method === 'initialize' ? { protocolVersion: '2025-03-26' } : method === 'tools/list' ? { tools: [] }
      : name === 'ecad_design_inspect_v1' ? { structuredContent: { design: { open: true, name: 'fixture' } } } : { name }
    const answer = () => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result }))
    if (name === 'slow') waiting.resolve(answer)
    else answer()
  })
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); return new Promise(done => server.close(done)) })
  const port = server.address().port
  const socket = net.createConnection({ host: '127.0.0.1', port }); await once(socket, 'connect')
  const setup = new AbortController()
  const session = await pcbAdapter.open({ port, socket, designPath: 'C:/fixture.rpcb', revalidate: async () => {} }, setup.signal)
  t.after(() => session.close())
  return { session, setup, waiting, requests, sockets, socket }
}

test('ending setup does not end an established design connection', async t => {
  const { session, setup, socket } = await editor(t)
  setup.abort()
  assert.deepEqual(await session.call('read', {}, AbortSignal.timeout(2000)), { name: 'read' })
  session.close()
  assert.ok(socket.destroyed)
})

test('cancelling a dispatched call returns promptly, never replays, and leaves the verified connection reusable', async t => {
  const { session, waiting, requests, sockets } = await editor(t)
  const stop = new AbortController()
  const pending = session.call('slow', {}, stop.signal)
  const answer = await waiting.promise
  stop.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  const queuedStop = new AbortController()
  const queued = session.call('never-send', {}, queuedStop.signal)
  queuedStop.abort()
  await assert.rejects(queued, { name: 'AbortError' })
  answer()
  assert.deepEqual(await session.call('read', {}, AbortSignal.timeout(2000)), { name: 'read' })
  assert.deepEqual(requests.slice(4), ['slow', 'read'])
  assert.equal(sockets.size, 1)
})

test('an abandoned response that never arrives is closed after the drain grace period', async t => {
  const { session, waiting, socket, requests } = await editor(t)
  const stop = new AbortController()
  const slow = assert.rejects(session.call('slow', {}, stop.signal), { name: 'AbortError' })
  await waiting.promise
  t.mock.timers.enable({ apis: ['setTimeout'] })
  stop.abort()
  await slow
  const queued = assert.rejects(session.call('never-send', {}), /disconnected/)
  t.mock.timers.tick(60_000)
  await queued
  assert.ok(socket.destroyed)
  assert.deepEqual(requests.slice(4), ['slow'])
})

test('closing a session with an unanswered request releases the socket and never dispatches queued work', async t => {
  const { session, waiting, socket, requests } = await editor(t)
  const slow = assert.rejects(session.call('slow', {}))
  await waiting.promise
  const queued = assert.rejects(session.call('never-send', {}), /disconnected/)
  session.close()
  await Promise.all([slow, queued])
  assert.ok(socket.destroyed)
  assert.deepEqual(requests.slice(4), ['slow'])
})
