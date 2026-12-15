/** Draw one rectangle on the requested board layers, with separate receipts for each creation. */
import { z } from 'zod'
import { boardAccuracy, boardTicks, boardUnit, inputUnits, nanometers } from './board-units.js'

const design = 'DESIGN_OUTLINE'
const placement = 'OUTLINE'
const layers = input => input.layers === 'both' ? [design, placement] : [input.layers]
const layerName = subclass => `BOARD GEOMETRY/${subclass}`
const options = subclass => ({
  class: 'BOARD GEOMETRY', subclass, fill: 'unfilled', net: '', grid_mode: 'none', corner: 'orthogonal', rect_mode: 'draw',
})
const input = z.strictObject({
  x: z.number(), y: z.number(), width: z.number().positive(), height: z.number().positive(),
  unit: z.enum(Object.keys(inputUnits)), layers: z.enum([design, placement, 'both']),
})
const point = z.tuple([z.number(), z.number()])
const bbox = z.tuple([point, point])
const checkpoint = z.strictObject({ units: boardUnit, accuracy: boardAccuracy, bbox })
const receiptSchema = z.strictObject({ layers: z.array(z.enum([design, placement])).min(1).max(2) })
const settings = z.object({ unit: boardUnit, accuracy: boardAccuracy })
const command = z.object({
  units: boardUnit, kind: z.literal('rectangle'), design_open: z.literal(true),
  session_active: z.literal(false), action_pending: z.literal(false), cleanup_pending: z.literal(false),
  error_code: z.literal(''), read_error: z.literal(''), created_count: z.int().nonnegative(), drawing_extents: bbox,
})
const alignment = z.object({
  status: z.literal('success'),
  data: z.object({
    design_modified: z.literal(false), operation: z.literal('get_auto_center_align_infos'),
    result: z.object({ boardOutline: z.object({ x0: z.int(), y0: z.int(), x1: z.int(), y1: z.int() }).nullable() }),
  }),
})
const blocked = reason => ({ status: 'blocked', reason })

// TODO(REDEDA-001): replace the empty-board assumption and post-write layer counts with class/subclass readback.
const mock = {
  id: 'REDEDA-001', operation: 'query_outline_by_class_subclass',
  assumed: '新测试板目标层为空，每笔成功回执对应该层一个闭合矩形。未独立核验对象数和轮廓。',
}

function corners(args, board) {
  const scale = 10 ** board.accuracy
  const [x, y, w, h] = [args.x, args.y, args.width, args.height].map(value => boardTicks(value, args.unit, board))
  if (![x, y, w, h, x + w, y + h].every(Number.isSafeInteger) || w <= 0 || h <= 0) return
  return [[x / scale, y / scale], [(x + w) / scale, (y + h) / scale]]
}

function ready(data, board, count) {
  const parsed = command.safeParse(data)
  if (!parsed.success || data.units !== board.units || data.created_count !== count) return false
  const [min, max] = parsed.data.drawing_extents
  return board.bbox[0].every((value, axis) => value >= min[axis] && board.bbox[1][axis] <= max[axis])
}

function configured(data, board, count, subclass) {
  return ready(data, board, count) && Object.entries(options(subclass)).every(([k, v]) => data.options?.[k] === v)
}

function completed(data, board, count, subclass) {
  const result = data?.last_result
  return configured(data, board, count, subclass) && data.state === 'completed'
    && result?.kind === 'rectangle' && result.layer === layerName(subclass) && result.board_saved === false
    && bbox.safeParse(result.bbox).success
    && board.bbox.every((p, i) => p.every((v, j) => result.bbox[i][j] === v))
}

async function prepare(args, read, { previous }) {
  if (previous) return blocked('fresh_board_required')
  const parsed = settings.safeParse(await read('settings'))
  if (!parsed.success) return blocked('invalid_board_settings')
  const board = { units: parsed.data.unit, accuracy: parsed.data.accuracy }
  const bounds = corners(args, board)
  if (!bounds) return blocked('invalid_board_coordinates')
  const target = { ...board, bbox: bounds }
  if (!ready(await read('status'), target, 0)) return blocked('rectangle_command_not_ready')
  const before = alignment.safeParse(await read('alignment'))
  if (!before.success) return blocked('invalid_outline_readback')
  if (before.data.data.result.boardOutline !== null) return blocked('outline_exists')
  return {
    status: 'ready', checkpoint: target, stages: layers(args), writeArgs: { first: bounds[0], second: bounds[1] },
  }
}

async function configure(stage, setup, board, prior) {
  if (!prior && !ready(await setup('initialize'), board, 0)) return 'rectangle_initialization_failed'
  if (!configured(await setup(stage), board, prior?.layers.length ?? 0, stage)) return 'rectangle_configuration_mismatch'
}

function receipt(data, args, board, prior) {
  const confirmed = prior?.layers ?? []
  const next = layers(args)[confirmed.length]
  if (completed(data, board, confirmed.length + 1, next)) return { layers: [...confirmed, next] }
}

async function verify({ input: args, checkpoint: board, receipt }, read) {
  const expected = layers(args)
  if (receipt.layers.length !== expected.length || expected.some((layer, i) => layer !== receipt.layers[i])) {
    return { status: 'unknown', reason: 'incomplete_outline_receipts', confirmedLayers: receipt.layers }
  }
  if (!completed(await read('status'), board, expected.length, expected.at(-1))) {
    return { status: 'unverified', reason: 'rectangle_status_mismatch' }
  }
  if (expected.includes(placement)) {
    // The placement reader reports OUTLINE in integer ticks. It cannot see DESIGN_OUTLINE.
    const after = alignment.safeParse(await read('alignment'))
    const outline = after.data?.data.result.boardOutline
    if (!outline || [outline.x0, outline.y0, outline.x1, outline.y1].some((v, i) =>
      v / 10 ** board.accuracy !== board.bbox[Math.floor(i / 2)][i % 2])) {
      return { status: 'unverified', reason: 'placement_outline_mismatch' }
    }
  }
  const factor = nanometers[board.units] / nanometers[inputUnits[args.unit]]
  const size = board.bbox[1].map((v, i) => Number(((v - board.bbox[0][i]) * factor).toPrecision(12)))
  return {
    status: 'mocked', gaps: [mock],
    evidence: {
      ...board, layers: expected.map(layerName), saved: false, placementBoundsVerified: expected.includes(placement),
      layerObjectsVerified: false, size: { width: size[0], height: size[1], unit: args.unit },
    },
  }
}

/**
 * @param scenario - enabled development scenario, absent in product hosts.
 * @returns the board outline provider, with the missing layer query confined to a fresh test project.
 */
export function drawRectangleOutline(scenario) {
  return {
    id: 'draw-rectangle-outline', version: 1, input, checkpoint, receiptSchema,
    description: '最小闭环新测试板画矩形板框。x、y 为左下角，width、height 为正，unit 为输入单位，layers 为 both 时画设计和自动放置两层。实际写入，不保存。分层查询暂用 mock，汇报 gaps。',
    tools: {
      settings: 'design_setting_design_inspect_v1', status: 'design_copper_rect_cc_status_v1',
      alignment: 'get_auto_center_align_infos', initialize: 'design_copper_rect_cc_initialize_v1',
      [design]: 'design_copper_rect_cc_configure_v1', [placement]: 'design_copper_rect_cc_configure_v1',
      create: 'design_copper_rect_cc_create_v1',
    },
    setup: ['initialize', design, placement], write: 'create', verificationTools: ['status', 'alignment'],
    calls: () => ({
      settings: {}, status: {}, alignment: { label_layer: 'ASSEMBLY', side: 'TOP' }, initialize: {},
      [design]: { options: options(design) }, [placement]: { options: options(placement) },
    }),
    enabled: assignment => scenario?.lifecycle === 'development'
      && assignment.scenario === scenario.id && assignment.action === 'create',
    prepare, configure, receipt, verify,
  }
}
