/** Offline Business recipe for component operations. No editor, storage or tool dispatcher. */
import { moveComponent } from '../capabilities/move-component.js'
import { rotateComponent } from '../capabilities/rotate-component.js'

const parameters = moveComponent.input.extend({ angle_deg: rotateComponent.input.shape.angle_deg })
const blocked = reason => ({ status: 'blocked', reason })

/**
 * Check a fixed segment against a trusted snapshot. Success never authorizes execution.
 * @param request - Explicit component, displacement, unit and signed angle.
 * @param scope - Host authorization, declared Business dependencies and resolved methods.
 * @returns A static preview or a rejection without a partial plan.
 */
export function checkComponentPlan(request, { authorized, dependencies, methods }) {
  if (authorized !== true) return blocked('not_authorized')
  const parsed = parameters.safeParse(request)
  if (!parsed.success) return blocked('invalid_input')
  const { refdes, dx, dy, unit, angle_deg } = parsed.data
  if ((!dx && !dy) || !angle_deg) return blocked('invalid_input')
  const steps = []
  for (const [skill, input] of [
    ['find-component', { refdes }],
    ['move-component', { refdes, dx, dy, unit }],
    ['rotate-component', { refdes, angle_deg }],
    ['find-component', { refdes }],
  ]) {
    if (!dependencies.has(skill)) return blocked('undeclared_dependency')
    const method = methods.get(skill)
    if (method?.id !== skill || method.version !== 1) return blocked('method_mismatch')
    const checked = method.input.safeParse(input)
    if (!checked.success) return blocked('invalid_input')
    steps.push({ skill, version: method.version, input: checked.data })
  }
  return { status: 'validated', steps }
}
