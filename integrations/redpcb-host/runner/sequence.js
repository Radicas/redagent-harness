/** Static previews only. The caller supplies trusted methods and scope separately. */
import { z } from 'zod'

const sequence = z.strictObject({
  version: z.literal(1),
  steps: z.array(z.strictObject({
    skill: z.string().min(1), version: z.int().positive(), input: z.json(),
  })).min(1),
})
const blocked = reason => ({ status: 'blocked', reason })

/**
 * Validate a nonempty sequence of literal capability inputs without dispatching tools.
 * @param request - Versioned steps from a recipe or explicit offline plan.
 * @param scope - Trusted permission snapshot, permitted method ids and resolved methods.
 * @returns All normalized steps or one rejection. Neither result grants execution rights.
 */
export function checkSequence(request, { authorized, dependencies, methods }) {
  if (authorized !== true) return blocked('not_authorized')
  const parsed = sequence.safeParse(request)
  if (!parsed.success) return blocked('invalid_input')
  const steps = []
  for (const { skill, version, input } of parsed.data.steps) {
    if (!dependencies.has(skill)) return blocked('undeclared_dependency')
    const method = methods.get(skill)
    if (method?.id !== skill || method.version !== version) return blocked('method_mismatch')
    const checked = method.input.safeParse(input)
    if (!checked.success || method.inputProblem?.(checked.data)) return blocked('invalid_input')
    steps.push({ skill, version, input: checked.data })
  }
  return { status: 'validated', steps }
}
