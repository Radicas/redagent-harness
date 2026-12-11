/** Run with `node --test integrations/redpcb-host/tests/min-loop.test.mjs`. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { actionAllowsCapability, actionSkills, loadBusinessActions } from '../business-actions.js'
import { capabilitySkills, loadBusinessCapabilities, parseBusinessCapabilities } from '../business-capabilities.js'
import { pcbAdapter } from '../adapters/pcb.js'
import { createBindings } from '../binding.js'
import { registerSkillCatalog } from '../skill-catalog.js'

const source = 'fixture capabilities'
const row = (tool, skills, extra = {}) => ({ tool, skills, ...extra })

test('a declaration carries one tool and every business skill that may expose it', () => {
  const catalog = parseBusinessCapabilities([
    row('export_gerber', ['export-gerber']),
    row('pdf_open', ['export-pdf'], { approval: 'free' }),
    { tool: 'ecad_file_save_v1', skill: 'save-pcb', arguments: 'empty-object', verification: 'editor-reply-only', label: 'save', report: 'receipt only' },
  ], source)
  assert.deepEqual([...catalog.keys()], ['export_gerber', 'pdf_open', 'ecad_file_save_v1'])
  assert.deepEqual(capabilitySkills(catalog.get('export_gerber')), ['export-gerber'])
  assert.deepEqual(capabilitySkills(catalog.get('pdf_open')), ['export-pdf'])
  // The legacy single-skill field stays readable for callers that build their own declarations.
  assert.deepEqual(capabilitySkills(catalog.get('ecad_file_save_v1')), ['save-pcb'])
  assert.deepEqual(capabilitySkills({ tool: 'x' }), [])
})

test('invalid declarations fail instead of silently exposing a wrong action', () => {
  const invalid = [
    [],
    [row('export_gerber', [])],
    [row('export_gerber', ['Export-Gerber'])],
    [row('export_gerber', ['export-gerber']), row('export_gerber', ['pcb-min-loop'])],
    [row('export_gerber', ['export-gerber'], { approval: 'always' })],
    // A reply-only call must stay gated and keep its user-facing report.
    [row('ecad_file_save_v1', ['save-pcb'], { approval: 'free', arguments: 'empty-object', verification: 'editor-reply-only', label: 'save', report: 'receipt' })],
    [row('ecad_file_save_v1', ['save-pcb'], { arguments: 'empty-object', verification: 'editor-reply-only', label: 'save' })],
    [row('Bad-Tool', ['export-gerber'])],
  ]
  for (const rows of invalid) assert.throws(() => parseBusinessCapabilities(rows, source), /Invalid business capability|Empty business capability|Duplicate business capability/iu)
})

test('the shipped capabilities stay atomic while the action catalog grants the loop its dependency tools', () => {
  const catalog = loadBusinessCapabilities()
  const loop = loadBusinessActions({ includeDevelopment: true }).get('pcb-min-loop')
  const save = catalog.get('ecad_file_save_v1')
  assert.equal(save.verification, 'editor-reply-only')
  assert.equal(save.approval, undefined)
  assert.deepEqual(capabilitySkills(save), ['save-pcb'])
  for (const capability of catalog.values()) assert.ok(!capabilitySkills(capability).includes('pcb-min-loop'))
  const loopTools = [...catalog.values()].filter(spec => actionAllowsCapability(loop, spec)).map(spec => spec.tool).sort()
  for (const tool of ['design_copper_rect_cc_create_v1', 'import_netlist', 'confirm_plc_ntl_comps', 'ecad_move_by_token_v1',
    'ecad_rotate_by_token_v1', 'design_copper_merge_apply_v1', 'design_void_rectangle_create_sized_v2', 'run_silkscreen_check_drc',
    'export_gerber', 'plctxt_export', 'ecad_file_save_v1', 'ecad_file_exit_v1']) assert.ok(loopTools.includes(tool), `${tool} is not delegable to the loop`)
  for (const tool of ['design_copper_rect_cc_initialize_v1', 'design_copper_rect_cc_configure_v1', 'configure_plc_ntl_comps',
    'pdf_open', 'pdf_set', 'pdf_close', 'plctxt_open', 'plctxt_set']) assert.equal(catalog.get(tool)?.approval, 'free', `${tool} must stay configuration-only`)
  // A declared tool never rides the host query allowlist: approval is decided in one place.
  for (const tool of catalog.keys()) assert.ok(!pcbAdapter.approvalFreeTools.includes(tool), `${tool} is both declared and approval-free`)
})

test('every catalogued action ships a body and the loop resolves only atomic dependencies', () => {
  const actions = loadBusinessActions({ includeDevelopment: true })
  for (const action of actions.values()) assert.ok(action.body.length > 0, `${action.id} has an empty body`)
  const loop = actions.get('pcb-min-loop')
  assert.ok(actionSkills(loop).length > 0)
  for (const skill of actionSkills(loop)) assert.equal(actions.get(skill)?.kind, 'skill')
})

test('the development loop is discoverable and readable by the project child', async () => {
  const child = { id: `rededa-${'a'.repeat(64)}` }
  let provider
  const ctx = { tools: { include: value => { provider = value } }, effect: mount => mount() }
  registerSkillCatalog(ctx, { actions: loadBusinessActions({ includeDevelopment: true }), isManagedChild: agent => agent === child })
  const listed = await provider.get('rededa_list_skills', child).execute({}, { agent: child })
  for (const action of ['pcb-min-loop', 'draw-rectangle-outline', 'import-netlist', 'export-gerber', 'save-pcb', 'exit-pcb']) {
    assert.ok(listed.skills.some(skill => skill.id === action), action)
  }
  const body = await provider.get('rededa_read_skill', child).execute({ skill: 'pcb-min-loop' }, { agent: child })
  assert.ok(body.content.includes('# PCB 编辑链路最小闭环'))
  assert.ok(!body.content.includes('design_copper_rect_cc_create_v1'))
})

function stubAdapter(tools) {
  return {
    kind: 'pcb',
    label: 'RedPCB',
    defaultTools: [...pcbAdapter.approvalFreeTools],
    approvalFreeTools: pcbAdapter.approvalFreeTools,
    async discover() { return { designPath: 'C:/pcb/board.rpcb' } },
    async open() {
      return {
        tools: tools.map(rawName => ({ rawName, inputSchema: { type: 'object' }, readOnly: false })),
        async call(rawName, args) { calls.push([rawName, args]); return { content: [{ type: 'text', text: `${rawName} ok` }] } },
        close() {},
      }
    },
  }
}

const calls = []

async function mounted({ direct = false, signal = new AbortController().signal } = {}) {
  calls.length = 0
  const adapter = stubAdapter(['design_copper_rect_cc_create_v1', 'configure_plc_ntl_comps', 'export_gerber', 'ecad_file_save_v1',
    'inspect_silkscreen_check', 'design_copper_merge_check_v1', 'pdf_set'])
  let asked = 0
  const bindings = createBindings({ adapters: { match: () => adapter }, capabilities: loadBusinessCapabilities(),
    directWrites: () => direct, authorize: async () => { asked += 1; return true } })
  bindings.ensure('board', signal)
  for (let attempt = 0; attempt < 100 && bindings.ensure('board').status !== 'ready'; attempt += 1) {
    await new Promise(done => setTimeout(done, 5))
  }
  assert.equal(bindings.ensure('board').status, 'ready')
  return { bindings, asked: () => asked }
}

test('the project binding exposes every compatible package-declared tool', async () => {
  const { bindings } = await mounted()
  const names = bindings.ensure('board').definitions.map(tool => tool.name).sort()
  for (const name of ['mcp__pcb__design_copper_rect_cc_create_v1', 'mcp__pcb__configure_plc_ntl_comps',
    'mcp__pcb__export_gerber', 'mcp__pcb__ecad_file_save_v1', 'mcp__pcb__inspect_silkscreen_check',
    'mcp__pcb__design_copper_merge_check_v1', 'mcp__pcb__pdf_set']) assert.ok(names.includes(name), name)
  assert.equal(names.length, 7)
})

test('reading a skill does not narrow the complete project binding', async () => {
  const child = { id: 'board' }
  let provider
  const ctx = { tools: { include: value => { provider = value } }, effect: mount => mount() }
  registerSkillCatalog(ctx, { actions: loadBusinessActions({ includeDevelopment: true }), isManagedChild: agent => agent === child })
  const { bindings } = await mounted()
  const before = bindings.ensure('board').definitions.map(tool => tool.name)
  await provider.get('rededa_read_skill', child).execute({ skill: 'save-pcb' }, { agent: child })
  const after = bindings.ensure('board').definitions.map(tool => tool.name)
  assert.deepEqual(after, before)
  assert.ok(after.includes('mcp__pcb__ecad_file_save_v1'))
  assert.ok(after.includes('mcp__pcb__export_gerber'))
  assert.ok(after.includes('mcp__pcb__configure_plc_ntl_comps'))
})

test('configuration-only calls remain free and managed project writes need no approval', async () => {
  const { bindings, asked } = await mounted({ direct: true })
  const definitions = bindings.ensure('board').definitions
  const byName = name => definitions.find(tool => tool.name === name)
  const exec = { agent: { session: { id: 'board' } }, signal: new AbortController().signal }
  assert.equal((await byName('mcp__pcb__configure_plc_ntl_comps').execute({ config: {} }, exec)).status, 'ok')
  assert.equal((await byName('mcp__pcb__pdf_set').execute({ '-o': 'C:/out/board.pdf' }, exec)).status, 'ok')
  assert.equal((await byName('mcp__pcb__inspect_silkscreen_check').execute({}, exec)).status, 'ok')
  assert.equal(asked(), 0)
  assert.equal((await byName('mcp__pcb__export_gerber').execute({ output: 'C:/out' }, exec)).status, 'ok')
  assert.equal(asked(), 0)
  // The in-place save keeps its exact-arguments rule before the approval.
  assert.equal((await byName('mcp__pcb__ecad_file_save_v1').execute({ path: 'C:/other.rpcb' }, exec)).reason, 'in_place_only')
  assert.equal(asked(), 0)
})
