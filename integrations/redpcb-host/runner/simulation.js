/** A fresh virtual board per request. No Host, tool registry, paths or editor transport. */
import { findComponent } from '../capabilities/find-component.js'
import { moveComponent } from '../capabilities/move-component.js'
import { rotateComponent } from '../capabilities/rotate-component.js'
import { checkComponentPlan, componentChecks } from './component-plan.js'
import { runSequence } from './pilot.js'

/**
 * Exercise the component recipe using only local reads and simulated receipts.
 * @param request - Component recipe input, never a caller-provided sequence.
 * @param signal - Cancellation of the engineer tool call.
 * @returns Simulated step evidence; no state survives the request.
 */
export async function simulateComponent(request, signal) {
  const methods = new Map([findComponent, moveComponent, rotateComponent].map(method => [method.id, method]))
  const plan = checkComponentPlan(request, { authorized: true, methods, dependencies: new Set(methods.keys()) })
  const part = { type: 'component', name: 'U1', position: [4945.6, 4447.5], units: 'mils', rotation: 0,
    side: 'top', footprint: 'SIM', locatable: true, match_count: 1, locatable_count: 1 }
  let token = 'initial'
  const result = await runSequence(plan, {
    signal, checks: componentChecks, admission: () => undefined,
    async dispatch({ skill, input }, index, guard) {
      const method = methods.get(skill)
      const read = async operation => {
        signal.throwIfAborted()
        if (operation === 'lookup') {
          const objects = input.refdes === part.name ? [{ ...part, token }] : []
          return { objects, total: objects.length, offset: 0, has_more: false }
        }
        if (operation !== 'list') throw new Error('Unsupported simulation read')
        return { units: part.units, accuracy: 1, total: 1, next_cursor: null, unsupported_types: [],
          objects: [{ type: 'component', editable: true, locked: false, token }] }
      }
      if (method === findComponent) return method.query(input, read)
      const prepared = await method.prepare(input, read)
      if (prepared.status !== 'ready') return prepared
      const { checkpoint, writeArgs } = prepared
      const reason = guard(checkpoint)
      if (reason) return { status: 'blocked', reason }
      signal.throwIfAborted()
      if (writeArgs.tokens[0] !== token) return { status: 'blocked', reason: 'stale_target' }
      token = `virtual-${index}`
      if (method === moveComponent) {
        part.position = [writeArgs.x_delta, writeArgs.y_delta].map((delta, axis) => Number((part.position[axis] + delta).toFixed(1)))
      } else if (method === rotateComponent) {
        if (writeArgs.origin_x !== part.position[0] || writeArgs.origin_y !== part.position[1]) return { status: 'blocked', reason: 'pivot_mismatch' }
        part.rotation = (part.rotation + writeArgs.angle_deg + 360) % 360
      } else return { status: 'blocked', reason: 'unsupported_method' }
      return method.verify({ input, checkpoint }, read)
    },
  })
  return { simulated: true, ...result }
}
