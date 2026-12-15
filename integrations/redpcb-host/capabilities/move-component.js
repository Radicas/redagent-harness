/** Move one placed component using a fresh editable token and verify the resulting placement. */
import { z } from 'zod'
import { boardAccuracy, boardUnit, nanometers } from './board-units.js'
import { findComponent } from './find-component.js'

const inputUnits = { mil: 'mils', mm: 'millimeters', inch: 'inches', um: 'microns', cm: 'centimeters' }
const point = z.tuple([z.number(), z.number()])
const editable = z.object({
  total: z.literal(1), next_cursor: z.null(), unsupported_types: z.array(z.string()).length(0),
  units: boardUnit, accuracy: boardAccuracy,
  objects: z.tuple([z.object({
    type: z.literal('component'), editable: z.literal(true), locked: z.literal(false),
    token: z.string().min(1).max(64).regex(/^\S+$/u),
  })]),
})
const receipt = z.object({ moved: z.literal(1), saved: z.literal(false).optional() })
const blocked = reason => ({ status: 'blocked', reason })

function displacement({ dx, dy, unit }, { units, accuracy }, position) {
  const scale = 10 ** accuracy
  const delta = []
  const target = []
  for (const [axis, value] of [dx, dy].entries()) {
    const start = Math.round(position[axis] * scale)
    const ticks = Math.sign(value) * Math.round(Math.abs(value) * nanometers[inputUnits[unit]] * scale / nanometers[units])
    if (![start, ticks, start + ticks].every(Number.isSafeInteger) || start / scale !== position[axis]) return
    delta.push(ticks === 0 ? 0 : ticks / scale)
    target.push((start + ticks) / scale)
  }
  return { delta, target }
}

/** The caller supplies only a reference and relative distances, never an editor handle. */
export const moveComponent = {
  id: 'move-component', version: 1,
  description: '按位号相对移动一个已放置器件。dx、dy 是带符号偏移量，不是目标坐标。自动换算板单位、按精度取整并读回核验，不保存。结果未知禁止重发移动。',
  input: findComponent.input.extend({ dx: z.number(), dy: z.number(), unit: z.enum(Object.keys(inputUnits)) }),
  tools: { ...findComponent.tools, list: 'ecad_objects_list_v1', apply: 'ecad_move_by_token_v1' },
  write: 'apply', verificationTools: ['lookup'],
  calls(input) {
    return {
      ...findComponent.calls(input),
      list: {
        cursor: null, detail: 'summary', editable_only: true,
        filter: { types: ['component'], nets: null, where: [{ field: 'refdes', op: 'eq', value: input.refdes }] },
        group_mode: 'member', locked: null, max_objects: 1000, order: 'canonical', page_size: 2,
        region: { kind: 'all' }, selectable_only: false, view: 'editable',
      },
    }
  },
  checkpoint: z.strictObject({
    position: point, delta: point, target: point, units: boardUnit,
    rotation: z.number(), side: z.string(), footprint: z.string(),
  }),
  receiptSchema: receipt,
  receipt(data) {
    return receipt.safeParse(data).data
  },
  async prepare(input, read) {
    if (input.dx === 0 && input.dy === 0) return blocked('zero_displacement')
    const raw = await read('lookup')
    const before = findComponent.interpret(raw, input)
    if (before.status !== 'verified') return blocked(before.reason ?? before.status)
    const page = editable.safeParse(await read('list'))
    if (!page.success) return blocked('unique_editable_component_required')
    const { position, rotation, side, footprint, units } = before
    const { token } = page.data.objects[0]
    // The list predicate is case-insensitive; require the same object as the exact lookup.
    if (token !== raw.objects[0].token || page.data.units !== units) return blocked('target_mismatch')
    const move = displacement(input, page.data, position)
    if (!move) return blocked('invalid_board_coordinates')
    const [x_delta, y_delta] = move.delta
    if (x_delta === 0 && y_delta === 0) return blocked('below_board_precision')
    return {
      status: 'ready', writeArgs: { tokens: [token], x_delta, y_delta },
      checkpoint: { position, rotation, side, footprint, units, ...move },
    }
  },
  async verify({ input, checkpoint }, read) {
    const after = findComponent.interpret(await read('lookup'), input)
    const { position, delta, target, units, rotation, side, footprint } = checkpoint
    if (after.status !== 'verified' || after.units !== units || after.rotation !== rotation || after.side !== side
      || after.footprint !== footprint || !target.every((value, axis) => value === after.position[axis])) {
      return { status: 'unverified', reason: 'move_readback_mismatch' }
    }
    return {
      status: 'verified', refdes: input.refdes,
      evidence: { before: position, delta, after: after.position, units, rotation, side, footprint, saved: false },
    }
  },
}
