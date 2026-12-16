/** Rotate one placed component about its current placement origin without saving. */
import { z } from 'zod'
import { boardUnit } from './board-units.js'
import { componentCalls, componentTools, editableComponent } from './editable-component.js'
import { findComponent } from './find-component.js'

const receipt = z.object({ rotated: z.literal(1), saved: z.literal(false).optional() })

// Compare equivalent signed and unsigned orientations, allowing only floating-point roundoff.
function sameAngle(a, b) {
  const diff = Math.abs(a % 360 - b % 360) % 360
  return Math.min(diff, 360 - diff) <= Number.EPSILON * 720
}

/** Relative rotation requires a fresh pivot and an unchanged placement after the write. */
export const rotateComponent = {
  id: 'rotate-component', version: 1,
  description: '按位号绕器件当前位置原地旋转，核验位置和朝向，不保存。结果未知禁止重发。',
  input: findComponent.input.extend({
    angle_deg: z.number().gt(-360).lt(360).describe('相对角度（度），正数逆时针，负数顺时针，不接受零或整圈。'),
  }),
  tools: { ...componentTools, apply: 'ecad_rotate_by_token_v1' },
  calls: componentCalls, write: 'apply', verificationTools: ['lookup'],
  checkpoint: z.strictObject({
    position: z.tuple([z.number(), z.number()]), units: boardUnit, rotation: z.number(),
    side: z.string(), footprint: z.string(),
  }),
  receiptSchema: receipt,
  receipt(data) { return receipt.safeParse(data).data },
  inputProblem: ({ angle_deg }) => sameAngle(angle_deg, 0) ? 'no_rotation' : undefined,
  async prepare(input, read) {
    const { angle_deg } = input
    const problem = rotateComponent.inputProblem(input)
    if (problem) return { status: 'blocked', reason: problem }
    const target = await editableComponent(input, read)
    if (target.status !== 'ready') return target
    const { position, rotation, side, footprint, units } = target.before
    const [origin_x, origin_y] = position
    return {
      status: 'ready', writeArgs: { tokens: [target.token], angle_deg, origin_x, origin_y },
      checkpoint: { position, rotation, side, footprint, units },
    }
  },
  async verify({ input, checkpoint }, read) {
    const after = findComponent.interpret(await read('lookup'), input)
    const { position, rotation, side, footprint, units } = checkpoint
    if (after.status !== 'verified' || after.units !== units || after.side !== side || after.footprint !== footprint
      || !position.every((value, axis) => value === after.position[axis]) || sameAngle(after.rotation, rotation)
      || !sameAngle(after.rotation, rotation % 360 + input.angle_deg)) {
      return { status: 'unverified', reason: 'rotation_readback_mismatch' }
    }
    return {
      status: 'verified', refdes: input.refdes,
      evidence: { position, units, before: rotation, after: after.rotation, angle_deg: input.angle_deg, side, footprint, saved: false },
    }
  },
}
