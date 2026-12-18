/** Run with `node --test integrations/redpcb-host/tests/binding.test.mjs`. */
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import net from 'node:net'
import test from 'node:test'
import { createAdapterRegistry } from '../adapters/registry.js'
import { pcbAdapter } from '../adapters/pcb.js'
import { createBindings } from '../binding.js'

const first = `rededa-${'a'.repeat(64)}`
const second = `rededa-${'b'.repeat(64)}`

async function waitFor(predicate) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (predicate()) return
    await new Promise(done => setTimeout(done, 5))
  }
  throw new Error('condition not reached')
}

function stubAdapter() {
  const state = { opens: 0, closes: 0, calls: [], openFails: undefined, callFails: undefined }
  const adapter = {
    kind: 'pcb',
    label: 'RedPCB',
    defaultTools: ['ecad_list'],
    recognizes: sessionId => sessionId === first || sessionId === second,
    async discover(sessionId) {
      return {
        designPath: `C:/pcb/${sessionId === first ? '123' : '321'}.rpcb`,
        pid: 1, generation: '1', port: 1, socket: { destroy() {} }, revalidate: async () => {},
      }
    },
    async open() {
      state.opens += 1
      if (state.openFails !== undefined) throw new Error(state.openFails)
      return {
        tools: [
          { rawName: 'ecad_list', description: 'List design objects', inputSchema: { type: 'object' }, readOnly: true },
          { rawName: 'ecad_delete', description: 'Delete design objects', inputSchema: { type: 'object' }, readOnly: false },
          { rawName: 'ecad_extra', description: 'Another read-only query', inputSchema: { type: 'object' }, readOnly: true },
        ],
        async call(rawName, args) {
          state.calls.push([rawName, args])
          if (state.callFails !== undefined) throw new Error(state.callFails)
          return { content: [{ type: 'text', text: `${rawName} ok` }] }
        },
        close() { state.closes += 1 },
      }
    },
  }
  return { adapter, state }
}

test('a routed session discovers the physical design without sharing its tool registry', async () => {
  const { adapter } = stubAdapter()
  const bindings = createBindings({ adapters: createAdapterRegistry([adapter]), designIdOf: id => id === second ? first : id })
  const entry = bindings.ensure(second)
  await waitFor(() => entry.status === 'ready')
  assert.equal(entry.designPath, 'C:/pcb/123.rpcb')
  assert.equal(bindings.describe(first), undefined)
  bindings.dispose(second)
})

test('each conversation exposes only its own read-only design tools and releases them with the Agent', async () => {
  const { adapter, state } = stubAdapter()
  const bindings = createBindings({ adapters: createAdapterRegistry([adapter]), authorize:()=>true })
  const entry = bindings.ensure(first)
  assert.equal(entry.status, 'connecting')
  await waitFor(() => bindings.describe(first)?.status === 'ready')
  assert.deepEqual(bindings.describe(first).tools, ['mcp__pcb__ecad_list'])
  assert.equal(bindings.describe(first).totalTools, 3)
  assert.equal(bindings.describe(second), undefined)

  const tool = entry.definitions[0]
  assert.equal(tool.name, 'mcp__pcb__ecad_list')
  assert.deepEqual(await tool.execute({ query: 'x' }, { agent: { session: { id: first } }, signal: AbortSignal.timeout(1000) }), {
    status: 'ok', content: [{ type: 'text', text: 'ecad_list ok' }],
  })
  assert.deepEqual(state.calls, [['ecad_list', { query: 'x' }]])

  bindings.dispose(first)
  assert.equal(state.closes, 1)
  assert.equal(bindings.describe(first), undefined)
})

test('broad exposure cannot expand the executable operation set', async () => {
  const { adapter } = stubAdapter()
  const bindings = createBindings({ adapters: createAdapterRegistry([adapter]), allowWrites: true })
  bindings.ensure(first)
  await waitFor(() => bindings.describe(first)?.status === 'ready')
  assert.deepEqual(bindings.describe(first).tools, ['mcp__pcb__ecad_list'])
})

test('negative zero from an editor result becomes zero in the lossless tool value', async () => {
  const { adapter } = stubAdapter()
  const open = adapter.open
  adapter.open = async () => {
    const session = await open()
    session.call = async () => ({
      content: [{ type: 'text', text: '{"loops":[[0,0,10,0]]}' }],
      structuredContent: { loops: [[-0, 0, 10, 0]], angle: { value: -0 } },
    })
    return session
  }
  const bindings = createBindings({ adapters: createAdapterRegistry([adapter]) })
  const entry = bindings.ensure(first)
  await waitFor(() => entry.status === 'ready')
  const result = await entry.definitions[0].execute({}, { agent: { session: { id: first } }, signal: AbortSignal.timeout(1000) })
  assert.equal(Object.is(result.structuredContent.loops[0][0], 0), true)
  assert.equal(Object.is(result.structuredContent.angle.value, 0), true)
  bindings.dispose(first)
})

test('autonomous engineers receive only curated or capability-declared editor tools', async () => {
  const { adapter } = stubAdapter()
  const bindings = createBindings({ adapters: createAdapterRegistry([adapter]),
    capabilities: new Map([['ecad_delete', { tool: 'ecad_delete', skills: ['draw'] }]]),
    autonomousAccess: () => true })
  const entry = bindings.ensure(first)
  await waitFor(() => entry.status === 'ready')
  assert.deepEqual(entry.definitions.map(tool => tool.rawName), ['ecad_list', 'ecad_delete'])
  bindings.dispose(first)
})

test('a PCB write requires a fresh decision on the same live design and exact arguments', async () => {
  const { adapter, state } = stubAdapter()
  let allow = false
  let whileWaiting = () => {}
  const asks = []
  const bindings = createBindings({ adapters: createAdapterRegistry([adapter]), capabilities: new Map([['ecad_delete', { tool: 'ecad_delete',skill:'draw' }]]),
    authorize: async (exec, name, reason, details) => { asks.push({name, reason, ...structuredClone({args:details.args,designPath:details.designPath})}); whileWaiting(); return allow },
  })
  const entry = bindings.ensure(first)
  await waitFor(() => entry.status === 'ready')
  const write = entry.definitions.find(tool => tool.name.endsWith('ecad_delete'))
  const exec = { agent: {session:{id:first}}, signal: AbortSignal.timeout(5000) }
  const args = {layer:'design_outline',width:60,height:40}
  assert.equal((await write.execute(args,{...exec,agent:{session:{id:second}}})).reason,'binding_changed')
  assert.equal(asks.length,0)
  assert.equal((await write.execute(args,exec)).reason,'not_approved');assert.deepEqual(state.calls,[])
  assert.equal(asks[0].designPath,'C:/pcb/123.rpcb');assert.deepEqual(asks[0].args,args)
  assert.ok(asks[0].reason.includes(JSON.stringify(args)))
  allow=true;whileWaiting=()=>{args.width=99}
  assert.equal((await write.execute(args,exec)).status,'ok');assert.equal(state.calls[0][1].width,60)
  allow=false;assert.equal((await write.execute(args,exec)).reason,'not_approved')
  allow=true;whileWaiting=()=>bindings.dispose(first)
  assert.equal((await write.execute(args,exec)).reason,'binding_changed');assert.equal(state.calls.length,1)
})

test('a managed project child executes every package-declared write without controller authorization', async () => {
  const { adapter, state } = stubAdapter()
  let approvals = 0
  const child = { session: { id: first } }
  const bindings = createBindings({ adapters: createAdapterRegistry([adapter]),
    capabilities: new Map([['ecad_delete', { skills: ['draw-rectangle-outline'] }]]),
    directWrites: agent => agent === child,
    authorize: async () => { approvals += 1; return false },
  })
  const entry = bindings.ensure(first)
  await waitFor(() => entry.status === 'ready')
  assert.deepEqual(entry.definitions.map(tool => tool.name), ['mcp__pcb__ecad_list', 'mcp__pcb__ecad_delete'])
  const write = entry.definitions.find(tool => tool.name.endsWith('ecad_delete'))
  assert.equal((await write.execute({ id: 1 }, { agent: child, signal: AbortSignal.timeout(1000) })).status, 'ok')
  assert.equal(approvals, 0)
  assert.deepEqual(state.calls, [['ecad_delete', { id: 1 }]])
  assert.equal((await write.execute({}, { agent: { session: { id: second } }, signal: AbortSignal.timeout(1000) })).reason, 'binding_changed')
  bindings.dispose(first)
  assert.equal((await write.execute({}, { agent: child, signal: AbortSignal.timeout(1000) })).reason, 'binding_changed')
})

test('explicit tools retain declared capabilities but cannot grant unclassified operations', async () => {
  const { adapter } = stubAdapter()
  const bindings = createBindings({ adapters: createAdapterRegistry([adapter]), tools: ['ecad_extra'],
    capabilities: new Map([['ecad_delete', { skills: ['draw-rectangle-outline'] }]]),
  })
  bindings.ensure(first)
  await waitFor(() => bindings.describe(first)?.status === 'ready')
  assert.deepEqual(bindings.describe(first).tools, ['mcp__pcb__ecad_delete'])
})

test('an explicit tool list replaces the curated read-only defaults', async () => {
  const { adapter } = stubAdapter()
  const bindings = createBindings({ adapters: createAdapterRegistry([adapter]), tools: ['ecad_delete'] })
  bindings.ensure(first)
  await waitFor(() => bindings.describe(first)?.status === 'ready')
  assert.deepEqual(bindings.describe(first).tools, [])
})

test('a conversation without a matching adapter reports unbound instead of guessing', async () => {
  const bindings = createBindings({ adapters: createAdapterRegistry([]) })
  bindings.ensure(first)
  await waitFor(() => bindings.describe(first)?.status === 'unavailable')
  assert.equal(bindings.describe(first).reason, 'unbound')
})

test('an unverifiable editor yields an unavailable binding, and a later attempt reconnects', async () => {
  const { adapter, state } = stubAdapter()
  state.openFails = 'mismatch'
  let clock = 0
  const bindings = createBindings({ adapters: createAdapterRegistry([adapter]), now: () => clock })
  bindings.ensure(first)
  await waitFor(() => bindings.describe(first)?.status === 'unavailable')
  assert.equal(bindings.describe(first).reason, 'mismatch')
  assert.deepEqual(bindings.describe(first).tools, [])
  assert.equal(state.opens, 1)

  bindings.ensure(first)
  await new Promise(done => setTimeout(done, 20))
  assert.equal(state.opens, 1, 'the retry delay suppresses a second attempt')

  clock = 10_000
  state.openFails = undefined
  bindings.ensure(first)
  await waitFor(() => bindings.describe(first)?.status === 'ready')
  assert.equal(state.opens, 2)
})

test('a failed design call closes the connection and reports why', async () => {
  const { adapter, state } = stubAdapter()
  const bindings = createBindings({ adapters: createAdapterRegistry([adapter]), authorize:()=>true })
  const entry = bindings.ensure(first)
  await waitFor(() => bindings.describe(first)?.status === 'ready')
  const tool = entry.definitions[0]
  state.callFails = 'disconnected'
  assert.deepEqual(await tool.execute({}, { agent: { session: { id: first } }, signal: AbortSignal.timeout(1000) }), { status: 'unavailable', reason: 'disconnected' })
  assert.equal(bindings.describe(first).status, 'unavailable')
  assert.equal(state.closes, 1)
})

test('the PCB adapter verifies the design over the same connection before listing or calling tools', async t => {
  let designName = '123'
  const methods = []
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    const message = JSON.parse(body)
    methods.push(message.method)
    if (message.method === 'initialize') {
      res.setHeader('Mcp-Session-Id', 'fixture')
      res.setHeader('Content-Type', 'application/json')
      return res.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-03-26' } }))
    }
    assert.equal(req.headers['mcp-session-id'], 'fixture')
    if (message.method === 'notifications/initialized') { res.writeHead(202); return res.end() }
    if (message.method === 'tools/list') {
      res.setHeader('Content-Type', 'application/json')
      return res.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { tools: [
        { name: 'ecad_list', description: 'List', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
        { name: 'ecad_delete', description: 'Delete', inputSchema: { type: 'object' } },
      ] } }))
    }
    res.setHeader('Content-Type', 'application/json')
    if (message.params?.name === 'ecad_design_inspect_v1') {
      return res.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { structuredContent: { design: { name: designName, open: true } } } }))
    }
    const isError = message.params?.name === 'ecad_delete'
    return res.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { isError, content: [{ type: 'text', text: message.params?.name }] } }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const port = server.address().port
  const connect = async () => {
    const socket = net.createConnection({ host: '127.0.0.1', port })
    await once(socket, 'connect')
    return socket
  }
  const endpoint = { designPath: 'C:/pcb/123.rpcb', pid: 1, generation: '1', port, revalidate: async () => {} }
  const session = await pcbAdapter.open({ ...endpoint, socket: await connect() }, AbortSignal.timeout(5000))
  assert.deepEqual(session.tools.map(tool => [tool.rawName, tool.readOnly]), [['ecad_list', true], ['ecad_delete', false]])
  assert.deepEqual((await session.call('ecad_list', {}, AbortSignal.timeout(5000))).content, [{ type: 'text', text: 'ecad_list' }])
  const refused = await session.call('ecad_delete', {}, AbortSignal.timeout(5000))
  assert.equal(refused.isError, true)
  assert.deepEqual(methods.slice(0, 4), ['initialize', 'notifications/initialized', 'tools/call', 'tools/list'])
  session.close()

  designName = '321'
  const before = methods.length
  await assert.rejects(pcbAdapter.open({ ...endpoint, socket: await connect() }, AbortSignal.timeout(5000)), /mismatch/)
  assert.deepEqual(methods.slice(before), ['initialize', 'notifications/initialized', 'tools/call'])
})
