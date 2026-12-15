/** Check whether the current design can supply a full silkscreen DRC request without running it. */
import { z } from 'zod'
import { boardAccuracy, boardUnit } from './board-units.js'

const drc = 'run_silkscreen_check_drc'
const layers = z.array(z.string().min(1)).refine(names =>
  new Set(names).size === names.length && names.every(name => !/_(TOP|BOTTOM)$/u.test(name)))
const inspection = z.object({
  status: z.literal('success'), state: z.literal('unchanged'), saved: z.literal(false),
  warnings: z.array(z.string()),
  data: z.object({
    units: boardUnit, accuracy: boardAccuracy,
    source_segments: z.int().nonnegative(), obstacle_objects: z.int().nonnegative(),
    source_text_blocks: z.array(z.int().positive()),
    config: z.looseObject({
      units: boardUnit, side: z.enum(['top', 'bottom', 'both']),
      text: z.boolean(), lines: z.boolean(), shapes: z.boolean(),
      source_layers: layers.min(1), obstacle_layers: layers,
      ignore_text_blocks: z.array(z.int().positive()).refine(ids => new Set(ids).size === ids.length),
      min_clearance: z.number().nonnegative(), min_line_length: z.number().nonnegative(),
      undefined_line_width: z.number().nonnegative(),
    }).refine(config => config.text || config.lines || config.shapes),
  }).refine(data => data.config.units === data.units),
})

function missingModule(result) {
  return result?.status === 'error' && result.state === 'unchanged' && result.saved === false
    && (result.error?.code === 'CAPABILITY_NOT_FOUND'
      || result.error?.code === 'BRIDGE_RESULT_UNCONFIRMED' && result.bridge_error?.code === 'CAPABILITY_NOT_FOUND')
}

/** The editor writes markers when running DRC. Only the configuration query is callable here. */
export const silkscreenCheck = {
  id: 'silkscreen-check', version: 1,
  description: '仅预检丝印检查，参数 {"operation":"preflight"}。核对配置和全量 DRC 参数，保留缺层警告。不会运行 DRC、写标记或统计违规。',
  input: z.strictObject({ operation: z.literal('preflight') }),
  tools: { inspect: 'inspect_silkscreen_check' },
  calls: () => ({ inspect: {} }),
  acceptsQueryError: (step, result) => step === 'inspect' && missingModule(result),
  async query(_input, read, { hasTool }) {
    if (!hasTool(drc)) return { status: 'unavailable', reason: 'drc_tool_missing', drcExecuted: false }
    const result = await read('inspect')
    if (missingModule(result)) return { status: 'unavailable', reason: 'silkscreen_module_missing', drcExecuted: false }
    const checked = inspection.safeParse(result)
    if (!checked.success) return { status: 'failed', reason: 'invalid_silkscreen_inspection', drcExecuted: false }
    const { data, warnings } = checked.data
    if (!hasTool(drc, { config: data.config, mode: 'all' })) {
      return { status: 'unavailable', reason: 'incompatible_drc_schema', drcExecuted: false, warnings }
    }
    return {
      status: 'verified', drcExecuted: false, units: data.units, accuracy: data.accuracy, side: data.config.side,
      sourceSegments: data.source_segments, sourceTextBlocks: data.source_text_blocks.length,
      obstacleObjects: data.obstacle_objects, warnings,
    }
  },
}
