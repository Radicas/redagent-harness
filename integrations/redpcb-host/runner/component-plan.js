/** Offline Business recipe for component operations. No editor, storage or tool dispatcher. */
import { moveComponent } from '../capabilities/move-component.js'
import { rotateComponent } from '../capabilities/rotate-component.js'
import { checkSequence } from './sequence.js'
import { isDeepStrictEqual } from 'node:util'

const parameters = moveComponent.input.extend({ angle_deg: rotateComponent.input.shape.angle_deg })
const blocked = reason => ({ status: 'blocked', reason })

function matches(actual, initial, position, rotation) {
  return actual.units === initial.units && actual.side === initial.side && actual.footprint === initial.footprint
    && isDeepStrictEqual(actual.position, position) && actual.rotation === rotation
}

/**
 * Restore only the verified move of the four-step recipe. A fresh lookup must agree.
 * @param row - Correlated durable move with validated checkpoint and receipt.
 * @param steps - Original validated component plan.
 * @returns Prior evidence and a read-only placement predicate, or no recovery.
 */
export function recoverComponentMove(row, steps) {
  const { evidence, checkpoint, input } = row
  if (steps.length !== 4 || steps.some((step, i) => step.version !== 1 || step.input.refdes !== input.refdes
    || step.skill !== ['find-component', 'move-component', 'rotate-component', 'find-component'][i])) return
  if (!evidence || !matches({ ...evidence, position: evidence.after }, checkpoint, checkpoint.target, checkpoint.rotation)
    || !isDeepStrictEqual(evidence.before, checkpoint.position) || !isDeepStrictEqual(evidence.delta, checkpoint.delta)) return
  return {
    result: { skill: row.skill, status: 'verified', refdes: input.refdes, evidence },
    matches: actual => actual.refdes === input.refdes && matches(actual, checkpoint, checkpoint.target, checkpoint.rotation),
  }
}

/** Compare fresh checkpoints and independent readback to verified component evidence. */
export const componentChecks = {
  before(index, checkpoint, steps) {
    const initial = steps[0].result
    const position = index === 1 ? initial.position : steps[1].result.evidence.after
    if (!matches(checkpoint, initial, position, initial.rotation)) return 'placement_changed'
  },
  final([first, moved, rotated, last]) {
    if (last.result.refdes !== first.result.refdes || !matches(last.result, first.result,
      moved.result.evidence.after, rotated.result.evidence.after)) return 'final_mismatch'
  },
}

/**
 * Check a fixed segment against a trusted snapshot. Success never authorizes execution.
 * @param request - Explicit component, displacement, unit and signed angle.
 * @param scope - Host authorization, declared Business dependencies and resolved methods.
 * @returns A static preview or a rejection without a partial plan.
 */
export function checkComponentPlan(request, scope) {
  if (scope.authorized !== true) return blocked('not_authorized')
  const parsed = parameters.safeParse(request)
  if (!parsed.success) return blocked('invalid_input')
  const { refdes, dx, dy, unit, angle_deg } = parsed.data
  return checkSequence({ version: 1, steps: [
    { skill: 'find-component', version: 1, input: { refdes } },
    { skill: 'move-component', version: 1, input: { refdes, dx, dy, unit } },
    { skill: 'rotate-component', version: 1, input: { refdes, angle_deg } },
    { skill: 'find-component', version: 1, input: { refdes } },
  ] }, scope)
}
