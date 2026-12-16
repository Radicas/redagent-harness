/** Conservative attribution for the development-only pcb-min-loop scenario. */
import { pcbAdapter } from '../adapters/pcb.js'
import { calls, unionMs } from './stats.js'

const labels = [
  '能力预检', '就绪核验', '画板框', '导入网表', '放置全部器件', '查找目标器件', '移动器件', '旋转器件',
  '同层画两块铜皮', '合并铜皮', '挖矩形空洞', '丝印检查', '全板缩放', '导出 Gerber', '导出 PDF',
  '导出器件坐标', '原地保存', '退出',
]

// Readiness may be reused across 0/1. The other two preflight skills also serve 11/15.
const skills = new Map([
  ['draw-rectangle-outline', 2], ['import-netlist', 3], ['place-components', 4], ['find-component', 5],
  ['move-component', 6], ['rotate-component', 7], ['create-copper-rectangle', 8], ['merge-copper', 9],
  ['create-copper-void', 10], ['zoom-fit', 12], ['export-gerber', 13], ['export-pdf', 14],
  ['save-pcb', 16], ['exit-pcb', 17],
])
const capabilities = new Map([
  ['start-environment', 'query'], ['find-component', 'query'], ['draw-rectangle-outline', 'write'],
  ['move-component', 'write'], ['rotate-component', 'write'], ['merge-copper', 'write'],
])
const host = new Set(['rededa_project', 'rededa_project_instance', 'rededa_project_status', 'rededa_ask_user',
  'rededa_answer_question', 'rededa_set_interaction_mode', 'pcb_current_design', 'pwsh'])

// The same copper rectangle tools serve both outlines and copper (2/8).
const editor = new Map(pcbAdapter.defaultTools.map(raw => [raw, null]))
for (const [step, names] of [
  [null, ['design_copper_rect_cc_initialize_v1', 'design_copper_rect_cc_configure_v1', 'design_copper_rect_cc_create_v1']],
  [2, ['design_draw_rectangle_create_v1', 'get_auto_center_align_infos']],
  [3, ['get_netlist_import_options', 'import_netlist']],
  [4, ['get_plc_ntl_comps_options', 'get_plc_ntl_comps_display_info', 'configure_plc_ntl_comps', 'confirm_plc_ntl_comps']],
  [6, ['ecad_move_by_token_v1']], [7, ['ecad_rotate_by_token_v1']],
  [9, ['design_copper_merge_check_v1', 'design_copper_merge_apply_v1', 'design_copper_merge_status_v1']],
  [10, ['design_void_rectangle_create_sized_v2']], [11, ['run_silkscreen_check_drc']],
  [12, ['ecad_display_zoom_fit_v1', 'ecad_display_zoom_inspect_v1']],
  [13, ['get_gerber_export_defaults', 'export_gerber']],
  [14, ['pdf_open', 'pdf_get', 'pdf_get_command', 'pdf_usage', 'pdf_set', 'pdf_export', 'pdf_close']],
  [15, ['plctxt_open', 'plctxt_get', 'plctxt_get_command', 'plctxt_set', 'plctxt_export', 'plctxt_close']],
  [16, ['ecad_file_save_v1']], [17, ['ecad_file_exit_v1']],
]) for (const raw of names) editor.set(raw, step)

// Match complete literal calls or the documented $exe assignment and call, never script fragments.
function exportCommand(command) {
  if (typeof command !== 'string') return null
  const text = command.trim()
  const match = /^\$exe\s*=\s*(['"])([^'"$`\r\n]+)\1[ \t]*(?:;|\r?\n)\s*&\s*\$exe\s+(.+)$/iu.exec(text)
    ?? /^&\s*(['"])([^'"$`\r\n]+)\1\s+(.+)$/u.exec(text)
    ?? /^(&\s*)?([\w.:\\/-]+)\s+(.+)$/u.exec(text)
  if (!match) return null
  const file = match[2].split(/[\\/]/u).at(-1).toLowerCase()
  const args = match[3].toLowerCase().split(/[ \t]+/u).map(arg => arg.replace(/^(['"])([\w.-]+)\1$/u, '$2')).join(' ')
  if (file === 'pdf_out.exe' && args === 'input.rpcb -o output.pdf') return 14
  if (file === 'plctxt.exe' && args === 'input.rpcb scratch.rpcb placements.txt') return 15
  return null
}

/**
 * @param exec The tools/execute dispatch, before the tool validates its arguments.
 * @returns Only fixed identifiers and classifications, never user arguments or unknown tool names.
 */
export function classify({ name, arguments: args, definition }) {
  if (name === 'rededa_execute_capability') {
    const skill = args?.skill
    const preflight = (skill === 'silkscreen-check' || skill === 'export-fpt-coordinates')
      && args?.input?.operation === 'preflight'
    const access = preflight ? 'query' : capabilities.get(skill) ?? null
    return { name, category: 'Capability', step: preflight ? 0 : access && (skills.get(skill) ?? null), access }
  }
  if (name === 'rededa_read_skill' || name === 'rededa_list_skills' || name === 'skill') {
    const step = name === 'rededa_read_skill' ? skills.get(args?.skill) ?? null : null
    return { name, category: 'Skill', step, access: 'query' }
  }
  if (typeof name === 'string' && name.startsWith('mcp__')) {
    const raw = name.startsWith('mcp__pcb__') ? name.slice('mcp__pcb__'.length) : null
    const known = editor.has(raw)
    const access = typeof definition?.query === 'boolean' ? (definition.query ? 'query' : 'write')
      : !known ? null : pcbAdapter.defaultTools.includes(raw) ? 'query' : 'write'
    return { name: known ? name : 'mcp', category: 'MCP', step: editor.get(raw) ?? null, access }
  }
  if (name === 'pwsh') {
    const step = exportCommand(args?.command)
    if (step !== null) return { name: step === 14 ? 'pdf_out.exe' : 'plctxt.exe', category: 'CLI', step, access: 'write' }
  }
  return { name: host.has(name) ? name : 'other', category: 'other', step: null, access: null }
}

/**
 * @param spans Run observations with explicit step ids; nested tools are reported separately.
 * @returns Steps 0–17 with observed wall coverage, not elapsed gaps or business verdicts.
 */
export function steps(spans) {
  const groups = Map.groupBy(spans.filter(s => s.kind === 'model' || s.kind === 'wait'
    || (s.kind === 'tool' && !s.nested)), s => s.step)
  return labels.map((label, step) => {
    const items = groups.get(step) ?? []
    const tools = items.filter(s => s.kind === 'tool')
    const waits = items.filter(s => s.kind === 'wait')
    const model = calls(items.filter(s => s.kind === 'model'))
    const tool = calls(tools)
    const totalMs = items.length ? unionMs(items) : null
    const status = !items.length ? null : tool.failedCount ? 'tool_failed' : totalMs === null ? 'incomplete'
      : tools.some(s => s.mocked) ? 'mocked' : 'observed'
    return {
      step, label, modelCount: model.count || null, modelMs: model.ms, toolCount: tool.count || null,
      toolMs: tool.ms, waitMs: waits.length ? unionMs(waits) : null, totalMs, status,
      methods: [...new Set(tools.map(s => s.category))].sort(),
    }
  })
}
