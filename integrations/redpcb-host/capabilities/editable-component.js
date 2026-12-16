/** Resolve a fresh editable component for a single placement edit. */
import { z } from 'zod'
import { boardAccuracy, boardUnit } from './board-units.js'
import { findComponent } from './find-component.js'

const editable = z.object({
  total: z.literal(1), next_cursor: z.null(), unsupported_types: z.array(z.string()).length(0),
  units: boardUnit, accuracy: boardAccuracy,
  objects: z.tuple([z.object({
    type: z.literal('component'), editable: z.literal(true), locked: z.literal(false),
    token: z.string().min(1).max(64).regex(/^\S+$/u),
  })]),
})

/** Shared read operations for movement and rotation. */
export const componentTools = { ...findComponent.tools, list: 'ecad_objects_list_v1' }

/**
 * @param input - exact reference designator supplied by the caller.
 * @returns the placement lookup and editable object query for that designator.
 */
export function componentCalls(input) {
  return {
    ...findComponent.calls(input),
    list: {
      cursor: null, detail: 'summary', editable_only: true,
      filter: { types: ['component'], nets: null, where: [{ field: 'refdes', op: 'eq', value: input.refdes }] },
      group_mode: 'member', locked: null, max_objects: 1000, order: 'canonical', page_size: 2,
      region: { kind: 'all' }, selectable_only: false, view: 'editable',
    },
  }
}

/**
 * @param input - validated operation input.
 * @param read - bound read operations for this invocation.
 * @returns a blocked result or the placement and handle for the immediate write only.
 */
export async function editableComponent(input, read) {
  const raw = await read('lookup')
  const before = findComponent.interpret(raw, input)
  if (before.status !== 'verified') return { status: 'blocked', reason: before.reason ?? before.status }
  const page = editable.safeParse(await read('list'))
  if (!page.success) return { status: 'blocked', reason: 'unique_editable_component_required' }
  const { token } = page.data.objects[0]
  // The list predicate is case-insensitive; require the same object as the exact lookup.
  if (token !== raw.objects[0].token || page.data.units !== before.units) return { status: 'blocked', reason: 'target_mismatch' }
  return { status: 'ready', before, token, accuracy: page.data.accuracy }
}
