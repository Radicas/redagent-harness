import assert from 'node:assert/strict'
import test from 'node:test'
import { createAdapterRegistry } from '../adapters/registry.js'
import { createBindings } from '../binding.js'
import { loadBusinessCapabilities } from '../business-capabilities.js'
import { fileOperationScope, supportsEngineerFileTool } from '../engineer-files.js'

const childId = `rededa-${'b'.repeat(64)}`
const draw = 'design_draw_rectangle_create_v1'
const save = 'ecad_file_save_v1'

async function waitFor(predicate) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (predicate()) return
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  throw new Error('binding did not become ready')
}

function fixture({ autonomousAccess, extraTools = [], externalQueries = [] } = {}) {
  const editorCalls = []
  const child = { id: childId, session: { id: childId } }
  const legacy = { id: childId, session: { id: childId } }
  let approvals = 0
  const adapter = {
    kind: 'pcb', label: 'RedPCB', defaultTools: externalQueries, externalQueries, recognizes: id => id === childId,
    async discover() { return { designPath: 'C:/fixtures/board.rpcb' } },
    async open() { return {
      tools: [
        { rawName: draw, inputSchema: { type: 'object' } },
        { rawName: save, inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
        ...extraTools.map(rawName => ({ rawName, inputSchema: { type: 'object', properties: {} } })),
      ],
      async call(rawName, args) {
        editorCalls.push({ name: rawName, input: args })
        return { content: [{ type: 'text', text: `${rawName} ok` }], ...(rawName === save ? { structuredContent: { saved: true } } : {}) }
      },
      close() {},
    } },
  }
  const bindings = createBindings({
    adapters: createAdapterRegistry([adapter]),
    capabilities: loadBusinessCapabilities(),
    autonomousAccess, supportsTool: supportsEngineerFileTool, fileOperationScope,
    ownsSession: (agent, id) => agent?.session?.id === id,
    directWrites: agent => agent === child,
    authorize: async () => { approvals += 1; return false },
  })
  return { bindings, child, legacy, editorCalls, approvals: () => approvals }
}

test('managed project writes use the same child conversation without controller approval', async () => {
  const f = fixture()
  const entry = f.bindings.ensure(childId)
  await waitFor(() => entry.status === 'ready')
  const byName = name => entry.definitions.find(tool => tool.name === `mcp__pcb__${name}`)
  const drawArgs = { layer: 'design_outline', corner1: [-30, -20], corner2: [30, 20], units: 'mm' }
  assert.equal((await byName(draw).execute(drawArgs, { agent: f.child, signal: AbortSignal.timeout(1000) })).status, 'ok')
  const saved = await byName(save).execute({}, { agent: f.child, signal: AbortSignal.timeout(1000) })
  assert.equal(saved.status, 'ok')
  assert.equal(saved.structuredContent.saved, true)
  assert.equal(saved.verification.designPath, 'C:/fixtures/board.rpcb')
  assert.equal(saved.verification.independentDiskCheck, false)
  assert.equal(f.approvals(), 0)
  assert.deepEqual(f.editorCalls, [{ name: draw, input: drawArgs }, { name: save, input: {} }])
})

test('an ordinary design conversation still uses its own approval path', async () => {
  const f = fixture()
  const entry = f.bindings.ensure(childId)
  await waitFor(() => entry.status === 'ready')
  const write = entry.definitions.find(tool => tool.name === `mcp__pcb__${draw}`)
  assert.equal((await write.execute({}, { agent: f.legacy, signal: AbortSignal.timeout(1000) })).reason, 'not_approved')
  assert.equal(f.approvals(), 1)
  assert.deepEqual(f.editorCalls, [])
})

test('autonomous access follows the live controller on an already connected editor', async () => {
  let autonomous = false
  const extra = 'inspect_board_stack'
  const external = 'pindelay_export_list_components'
  const exports = ['pdf_set', 'pdf_export', 'plctxt_set', 'plctxt_export']
  const changeBoard = ['ecad_file_new_pcb_v1', 'ecad_file_open_pcb_v1', 'ecad_file_save_as_v1']
  const f = fixture({
    autonomousAccess: id => id === childId && autonomous,
    extraTools: [extra, external, ...exports, ...changeBoard, 'import_netlist'], externalQueries: [external],
  })
  const exec = { agent: f.child, signal: AbortSignal.timeout(5000) }
  const find = name => f.bindings.ensure(childId).definitions.find(d => d.name === `mcp__pcb__${name}`)
  const entry = f.bindings.ensure(childId)
  await waitFor(() => entry.status === 'ready')
  const session = f.bindings.currentSession(childId)
  assert.equal(find(extra), undefined)
  assert.equal(find('pdf_export'), undefined)
  assert.equal((await find(external).execute({}, exec)).reason, 'not_approved')
  autonomous = true
  assert.equal(find(extra), undefined)
  const cached = find(external)
  for (const name of [external, ...exports]) assert.equal((await find(name).execute({}, exec)).status, 'ok', name)
  const input = { source: 'kNetlist', netlist_path: 'D:/inputs/demo.txt' }
  assert.equal((await find('import_netlist').execute(input, exec)).status, 'ok')
  assert.deepEqual(f.editorCalls.at(-1), { name: 'import_netlist', input })
  assert.equal(f.approvals(), 1)
  for (const name of changeBoard) assert.equal(find(name), undefined)
  assert.equal((await find(save).execute({ path: 'C:/other.rpcb' }, exec)).reason, 'in_place_only')
  const pending = cached.execute({}, exec)
  autonomous = false
  assert.equal((await pending).reason, 'binding_changed')
  assert.equal((await cached.execute({}, exec)).reason, 'binding_changed')
  assert.equal(find(extra), undefined)
  assert.equal(find('plctxt_export'), undefined)
  assert.equal((await find(external).execute({}, exec)).reason, 'not_approved')
  assert.equal(f.approvals(), 2)
  assert.equal(f.editorCalls.length, exports.length + 2)
  assert.equal(f.bindings.currentSession(childId), session)
})
