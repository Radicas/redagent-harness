/** Deterministic RedPCB responses for the native tool tests and keyless session replay. */
import { pcbAdapter } from '../adapters/pcb.js'

export const mergeRequest = {
  skill: 'merge-copper',
  input: { primary_token: 'shape-A', shape_tokens: ['shape-B'], net: 'VCC', subclass: 'ETCH/TOP' },
}

const shape = (token, bbox) => ({
  type: 'shape', token, bbox, editable: true, locked: false, net: 'VCC', subclass: 'ETCH/TOP',
})
const targets = {
  primary_token: { type: 'string' }, shape_tokens: { type: 'array', minItems: 1, items: { type: 'string' } },
}
const tool = (rawName, properties = {}) => ({
  rawName, inputSchema: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false },
})

/** Simulate a placed component and two overlapping shapes in one design. */
export function copperEditor(designPath) {
  const calls = []
  const tools = [
    tool('bridge_ping_v1'), tool('ecad_design_inspect_v1'), tool('design_setting_design_inspect_v1'),
    tool('get_auto_center_align_infos', { label_layer: { type: 'string' }, side: { type: 'string' } }),
    tool('design_copper_rect_cc_status_v1'), tool('design_copper_rect_cc_initialize_v1'),
    tool('design_copper_rect_cc_configure_v1', { options: { type: 'object' } }),
    tool('design_copper_rect_cc_create_v1', { first: { type: 'array' }, second: { type: 'array' } }),
    ...['plctxt_usage', 'plctxt_open', 'plctxt_set', 'plctxt_get', 'plctxt_export', 'plctxt_close'].map(name => tool(name)),
    tool('inspect_silkscreen_check'),
    tool('run_silkscreen_check_drc', { config: { type: 'object' }, mode: { type: 'string', enum: ['all'] } }),
    tool('design_findbyname_query_v1', {
      object_type: { type: 'string' }, name: { type: 'string', minLength: 1, maxLength: 128 },
      match_mode: { enum: ['exact', 'wildcard'], type: 'string' },
      offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 200 },
    }),
    tool('ecad_objects_list_v1', Object.fromEntries([
      'cursor', 'detail', 'editable_only', 'filter', 'group_mode', 'locked', 'max_objects', 'order', 'page_size',
      'region', 'selectable_only', 'view',
    ].map(field => [field, {}]))),
    tool('ecad_move_by_token_v1', {
      tokens: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 1000 },
      x_delta: { type: 'number', minimum: -1e9, maximum: 1e9 },
      y_delta: { type: 'number', minimum: -1e9, maximum: 1e9 },
    }),
    tool('ecad_rotate_by_token_v1', {
      tokens: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 1000 },
      angle_deg: { type: 'number', minimum: -360, maximum: 360 },
      origin_x: { type: 'number', minimum: -1e9, maximum: 1e9 },
      origin_y: { type: 'number', minimum: -1e9, maximum: 1e9 },
    }),
    tool('design_copper_merge_check_v1', targets), tool('design_copper_merge_apply_v1', targets),
    tool('design_copper_merge_status_v1'), tool('ecad_file_save_v1'),
  ]
  const editor = {
    calls, tools, generation: '1234', applied: false, outlines: [], boardOutline: null,
    position: [4945.6, 4447.5], units: 'mils', accuracy: 1, componentId: 3, rotation: 0,
    adapter: {
      ...pcbAdapter,
      async discover() { return { designPath, pid: 12, generation: editor.generation, port: 3210 } },
      async open() {
        return {
          tools, close() {},
          async call(name, args, signal, preflight) {
            signal.throwIfAborted()
            if (!await preflight()) throw new Error('disconnected')
            calls.push(name)
            const reply = editor.reply(name, args)
            const structuredContent = editor.intercept ? await editor.intercept(name, reply, signal) : reply
            return { structuredContent, isError: structuredContent?.status === 'error' }
          },
        }
      },
    },
    reply(name, args) {
      switch (name) {
        case 'bridge_ping_v1': return { pong: true }
        case 'get_auto_center_align_infos': return {
          status: 'success', data: { design_modified: false, operation: name, result: { boardOutline: editor.boardOutline } },
        }
        case 'design_copper_rect_cc_configure_v1':
        case 'design_copper_rect_cc_create_v1':
        case 'design_copper_rect_cc_status_v1':
        case 'design_copper_rect_cc_initialize_v1': {
          if (args.options) editor.options = args.options
          if (args.first) {
            const layer = `${editor.options.class}/${editor.options.subclass}`
            editor.outlines.push({ layer, bbox: [args.first, args.second], kind: 'rectangle', board_saved: false })
            if (editor.options.subclass === 'OUTLINE') {
              const [x0, y0, x1, y1] = [...args.first, ...args.second].map(v => Math.round(v * 10 ** editor.accuracy))
              editor.boardOutline = { x0, y0, x1, y1 }
            }
          }
          return {
            units: editor.units, drawing_extents: [[-25000, -25000], [25000, 25000]],
            state: editor.outlines.length ? 'completed' : 'idle', kind: 'rectangle', design_open: true,
            session_active: false, action_pending: false, cleanup_pending: false, read_error: '', error_code: '',
            options: editor.options ?? {}, created_count: editor.outlines.length, last_result: editor.outlines.at(-1) ?? null,
          }
        }
        case 'inspect_silkscreen_check': return {
          status: 'success', state: 'unchanged', saved: false, warnings: ['Missing layer: MANUFACTURING/NO_SILKSCREEN_TOP'],
          data: {
            units: editor.units, accuracy: editor.accuracy, source_segments: 0, source_text_blocks: [], obstacle_objects: 0,
            config: {
              units: editor.units, side: 'both', text: true, lines: true, shapes: true, ignore_text_blocks: [],
              source_layers: ['REF DES/SILKSCREEN'], obstacle_layers: ['MANUFACTURING/NO_SILKSCREEN'],
              min_clearance: 4, min_line_length: 10, undefined_line_width: 6,
            },
          },
        }
        case 'plctxt_usage': return { status: 'success', data: { operation: 'plctxt_usage', usage: 'plctxt input scratch output' } }
        case 'ecad_design_inspect_v1': return { design: { open: true, name: designPath.split(/[\\/]/u).pop().slice(0, -5) } }
        case 'design_setting_design_inspect_v1': return { unit: editor.units, accuracy: editor.accuracy }
        case 'design_findbyname_query_v1': {
          const objects = args.name === 'U1' ? [{
            type: 'component', name: 'U1', token: `component-${editor.componentId}`, position: editor.position,
            units: editor.units, rotation: editor.rotation, side: 'top', footprint: 'VRB_D-6W', locatable: true, match_count: 1, locatable_count: 1,
          }] : []
          return { objects, total: objects.length, offset: 0, has_more: false }
        }
        case 'ecad_objects_list_v1': {
          if (args.filter.types[0] === 'component') {
            return {
              total: 1, next_cursor: null, unsupported_types: [], units: editor.units, accuracy: editor.accuracy,
              objects: [{ type: 'component', token: `component-${editor.componentId}`, editable_token: null, editable: true, locked: false }],
            }
          }
          const objects = editor.applied ? [shape('shape-C', [[0, 0], [15, 15]])]
            : [shape('shape-A', [[0, 0], [10, 10]]), shape('shape-B', [[5, 5], [15, 15]])]
          return { objects, total: objects.length, next_cursor: null, unsupported_types: [], units: 'mils' }
        }
        case 'ecad_move_by_token_v1': {
          if (args.tokens.length !== 1 || args.tokens[0] !== `component-${editor.componentId}`) throw new Error('Invalid target')
          editor.componentId++
          editor.position = [args.x_delta, args.y_delta].map((delta, axis) =>
            Number((editor.position[axis] + delta).toFixed(editor.accuracy)))
          return { moved: 1 }
        }
        case 'ecad_rotate_by_token_v1': {
          if (args.tokens.length !== 1 || args.tokens[0] !== `component-${editor.componentId}`
            || args.origin_x !== editor.position[0] || args.origin_y !== editor.position[1]) throw new Error('Invalid pivot or target')
          editor.componentId++
          editor.rotation = (editor.rotation + args.angle_deg + 360) % 360
          return { rotated: 1 }
        }
        case 'design_copper_merge_check_v1': return { mergeable: true, shape_count: 2, subclass: 'ETCH/TOP' }
        case 'design_copper_merge_apply_v1':
          editor.applied = true
          return { queued: true, job_id: 42, merged_count: 1, saved: false, subclass: 'ETCH/TOP' }
        case 'design_copper_merge_status_v1': return { job_id: 42, state: 'completed', saved: false, token: 'shape-C', error_code: null }
        default: throw new Error(`Unexpected editor call ${name}`)
      }
    },
  }
  return editor
}
