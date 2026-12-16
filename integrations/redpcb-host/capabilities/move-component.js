/** Move one placed component using a fresh editable token and verify the resulting placement. */
import { z } from 'zod'
import { boardTicks, boardUnit, inputUnits } from './board-units.js'
import { componentCalls, componentTools, editableComponent } from './editable-component.js'
import { findComponent } from './find-component.js'

const point = z.tuple([z.number(), z.number()])
const receipt = z.object({ moved: z.literal(1), saved: z.literal(false).optional() })
const blocked = reason => ({ status: 'blocked', reason })

function displacement({ dx, dy, unit }, { units, accuracy }, position) {
  const scale = 10 ** accuracy
  const delta = []
  const target = []
  for (const [axis, value] of [dx, dy].entries()) {
    const start = Math.round(position[axis] * scale)
    const ticks = boardTicks(value, unit, { units, accuracy })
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
  tools: { ...componentTools, apply: 'ecad_move_by_token_v1' },
  write: 'apply', verificationTools: ['lookup'],
  calls: componentCalls,
  checkpoint: z.strictObject({
    position: point, delta: point, target: point, units: boardUnit,
    rotation: z.number(), side: z.string(), footprint: z.string(),
  }),
  receiptSchema: receipt,
  receipt(data) {
    return receipt.safeParse(data).data
  },
  inputProblem: ({ dx, dy }) => dx === 0 && dy === 0 ? 'zero_displacement' : undefined,
  async prepare(input, read) {
    const problem = moveComponent.inputProblem(input)
    if (problem) return blocked(problem)
    const target = await editableComponent(input, read)
    if (target.status !== 'ready') return target
    const { position, rotation, side, footprint, units } = target.before
    const { token, accuracy } = target
    const move = displacement(input, { units, accuracy }, position)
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
