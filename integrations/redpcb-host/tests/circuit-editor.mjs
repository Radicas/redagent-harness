/** Minimal native read fixture for managed circuit-analysis Session tests. */
import { copperEditor } from './copper-editor.mjs'

/** @returns A native adapter exposing a stable four-component circuit and no editing operations. */
export function circuitEditor(designPath) {
  const editor = copperEditor(designPath)
  const original = editor.reply
  const bbox = [[0, 0], [1, 1]]
  const connections = { U6: ['ETH_TXP', 'ETH_TXN', 'E3.3V', 'GND_IN', 'OSCIN'], R31: ['ETH_TXN', 'E3.3V'],
    U3: ['PULSE_OUT', 'E3.3V', 'GND_IN'], R40: ['PULSE_OUT', 'GND_IN'] }
  const components = Object.keys(connections).map((name, index) => ({ type: 'component', name,
    token: 'sel-component-' + String(index + 1).padStart(8, '0'), match_count: 1, units: 'mils',
    locatable: true, locatable_count: 1, position: [index * 10, 0], rotation: 0, side: 'top', footprint: 'QFN', bbox }))
  const nets = [...new Set(Object.values(connections).flat())].map((name, index) => ({ ...components[0], type: 'net',
    name, token: 'sel-net-' + String(index + 1).padStart(8, '0') }))
  const pins = Object.entries(connections).flatMap(([pinRefdes, names]) => names.map(net => ({ type: 'pin', pinRefdes,
    token: 'sel-pin-' + pinRefdes + '-' + net, net, bbox, locked: false })))
  const page = objects => ({ units: 'mils', accuracy: 1, total: objects.length, next_cursor: null,
    unsupported_types: [], objects })
  editor.tools = editor.tools.filter(tool => ['bridge_ping_v1', 'ecad_design_inspect_v1',
    'design_setting_design_inspect_v1', 'get_auto_center_align_infos', 'design_findbyname_query_v1', 'ecad_objects_list_v1'].includes(tool.rawName))
  editor.tools.push({ rawName: 'ecad_objects_children_v1', inputSchema: { type: 'object', properties: { token: { type: 'string' } }, required: ['token'], additionalProperties: false } })
  const open = editor.adapter.open
  editor.adapter.open = async (...args) => ({ ...await open(...args), tools: editor.tools })
  editor.reply = (name, args) => {
    if (name === 'design_findbyname_query_v1') {
      const objects = args.object_type === 'component' ? components : nets
      return { offset: 0, total: objects.length, has_more: false, objects }
    }
    if (name === 'ecad_objects_list_v1') return page(args.filter.types[0] === 'pin' ? pins : [])
    return original(name, args)
  }
  return editor
}
