import assert from 'node:assert/strict'
import test from 'node:test'
import { classify, steps } from '../performance/steps.js'

const capability = (skill, input = {}) => classify({ name: 'rededa_execute_capability', arguments: { skill, input } })
const mcp = raw => classify({ name: `mcp__pcb__${raw}` })
const shell = command => classify({ name: 'pwsh', arguments: { command } })

test('uses dispatch arguments and separates preflight from export and DRC', () => {
  for (const skill of ['silkscreen-check', 'export-fpt-coordinates']) {
    assert.deepEqual(capability(skill, { operation: 'preflight' }), {
      name: 'rededa_execute_capability', category: 'Capability', step: 0, access: 'query',
    })
    assert.equal(capability(skill).step, null)
    assert.equal(classify({ name: 'rededa_read_skill', arguments: { skill } }).step, null)
  }
  assert.equal(capability('start-environment').step, null)
  assert.equal(capability('draw-rectangle-outline').step, 2)
  assert.equal(capability('find-component').access, 'query')
  assert.equal(capability('move-component').access, 'write')
  assert.deepEqual(capability('rotate-component', { refdes: 'U1', angle_deg: 90 }), {
    name: 'rededa_execute_capability', category: 'Capability', step: 7, access: 'write',
  })
  assert.equal(capability('merge-copper').step, 9)
  assert.deepEqual(classify({ name: 'rededa_read_skill', arguments: { skill: 'create-copper-rectangle' } }), {
    name: 'rededa_read_skill', category: 'Skill', step: 8, access: 'query',
  })
  assert.equal(classify({ name: 'rededa_read_skill', args: { skill: 'save-pcb' } }).step, null)
})

test('maps only unambiguous PCB tools and keeps declared query/write separate from step', () => {
  for (const [raw, step] of [
    ['design_draw_rectangle_create_v1', 2], ['import_netlist', 3], ['confirm_plc_ntl_comps', 4],
    ['ecad_move_by_token_v1', 6], ['ecad_rotate_by_token_v1', 7], ['design_copper_merge_apply_v1', 9],
    ['design_void_rectangle_create_sized_v2', 10], ['run_silkscreen_check_drc', 11], ['export_gerber', 13],
    ['pdf_export', 14], ['plctxt_export', 15], ['ecad_file_save_v1', 16], ['ecad_file_exit_v1', 17],
  ]) assert.deepEqual(mcp(raw), { name: `mcp__pcb__${raw}`, step, category: 'MCP', access: 'write' })
  assert.equal(mcp('ecad_display_zoom_fit_v1').step, 12)
  for (const raw of ['inspect_silkscreen_check', 'plctxt_usage', 'design_findbyname_query_v1']) {
    assert.equal(mcp(raw).step, null)
    assert.equal(mcp(raw).access, 'query')
  }
  assert.equal(mcp('design_copper_rect_cc_create_v1').step, null)
  assert.equal(mcp('design_copper_rect_cc_create_v1').access, 'write')
})

test('keeps trusted host tool names but never copies unknown identifiers, commands or paths', () => {
  for (const name of ['rededa_project', 'rededa_project_instance', 'rededa_ask_user']) {
    assert.equal(classify({ name }).name, name)
  }
  for (const call of [mcp('secret'), capability('secret'), classify({ name: 'secret' }),
    classify({ name: 'mcp__secret__pdf_export' }), shell('Get-Content C:\\secret')]) {
    assert.doesNotMatch(JSON.stringify(call), /secret/u)
    assert.equal(call.step, null)
  }
  assert.equal(classify({ name: 'mcp__pcb__secret', definition: { query: true } }).access, 'query')
})

test('recognizes only explicit export invocations, not checks, arbitrary scripts or import mode', () => {
  for (const command of ['Test-Path C:\\pdf_out.exe', 'echo plctxt.exe', '& $exe input.rpcb -o output.pdf',
    'plctxt.exe -r input.rpcb scratch.rpcb placements.txt', 'pdf_out.exe --help',
    'pdf_out.exe input.rpcb -o output.pdf; plctxt.exe input.rpcb scratch.rpcb placements.txt',
    '# pdf_out.exe input.rpcb -o output.pdf', 'notpdf_out.exe input.rpcb -o output.pdf']) {
    assert.equal(shell(command).category, 'other', command)
  }
  assert.deepEqual(shell("& 'C:\\secret dir\\pdf_out.exe' input.rpcb -o output.pdf"), {
    name: 'pdf_out.exe', category: 'CLI', step: 14, access: 'write',
  })
  assert.deepEqual(shell("$exe='C:\\secret\\plctxt.exe'; & $exe input.rpcb scratch.rpcb placements.txt"), {
    name: 'plctxt.exe', category: 'CLI', step: 15, access: 'write',
  })
})

const tool = (step, start, end, extra) => ({ kind: 'tool', step, start, end, category: 'MCP', failed: false, ...extra })

test('accepts quoted literal file arguments but not dynamic paths or unterminated quotes', () => {
  assert.equal(shell(`pdf_out.exe 'input.rpcb' -o "output.pdf"`).step, 14)
  assert.equal(shell(`& "$dir\\pdf_out.exe" input.rpcb -o output.pdf`).step, null)
  assert.equal(shell(`pdf_out.exe 'input.rpcb -o output.pdf`).step, null)
})

test('keeps 18 ordered rows and does not attach shared spans to adjacent steps', () => {
  const rows = steps([tool(null, 0, 6), { kind: 'model', step: null, start: 2, end: 4 }, tool(16, 6, 8)])
  assert.deepEqual(rows.map(row => row.step), Array.from({ length: 18 }, (_, i) => i))
  assert.deepEqual(rows[0], { step: 0, label: '能力预检', modelCount: null, modelMs: null,
    toolCount: null, toolMs: null, waitMs: null, totalMs: null, status: null, methods: [] })
  assert.equal(rows[16].modelCount, null)
  assert.equal(rows[16].status, 'observed')
})

test('counts outer calls and unions overlaps without charging delayed exports for the save gap', () => {
  const rows = steps([tool(14, 100, 110, { category: 'CLI' }), tool(14, 1, 9), tool(16, 20, 80),
    tool(14, 2, 4, { nested: true }), { kind: 'model', step: 14, start: 0, end: 5 },
    { kind: 'wait', step: 14, start: 7, end: 10 }, { kind: 'wait', step: 14, start: 8, end: 11 }])
  assert.deepEqual(rows[14], { step: 14, label: '导出 PDF', modelCount: 1, modelMs: 5, toolCount: 2,
    toolMs: 18, waitMs: 4, totalMs: 21, status: 'observed', methods: ['CLI', 'MCP'] })
})

test('reports mock, failure and partial observations without inferring business acceptance', () => {
  const rows = steps([tool(2, 4, 10, { category: 'Capability', mocked: true }), tool(2, 5, 9, { nested: true }),
    tool(3, 6, 8, { failed: true }), tool(4, 2, null), tool(5, 7, 2)])
  assert.equal(rows[2].status, 'mocked')
  assert.deepEqual(rows[2].methods, ['Capability'])
  assert.equal(rows[3].status, 'tool_failed')
  for (const row of rows.slice(4, 6)) {
    assert.equal(row.status, 'incomplete')
    assert.equal(row.toolCount, 1)
    assert.equal(row.toolMs, null)
    assert.equal(row.totalMs, null)
  }
})
