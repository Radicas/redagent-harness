/** Read a bounded, non-atomic PCB snapshot. Only normalized rows leave the capture session. */
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { designMatches } from '../adapters/pcb.js'
import { boardAccuracy, boardUnit } from './board-units.js'

const pageSize = 200
const limits = { components: 1000, nets: 10000, pins: 20000, shapes: 20000 }
const name = z.string().min(1).max(128).refine(value => value.trim().length > 0)
const point = z.tuple([z.number(), z.number()])
const box = z.tuple([point, point]).refine(([[x, y], [u, v]]) => x <= u && y <= v)
const settings = z.object({ unit: boardUnit, accuracy: boardAccuracy })
const frame = z.object({ status: z.literal('success'), data: z.object({
  operation: z.literal('get_auto_center_align_infos'), design_modified: z.literal(false),
  result: z.object({ boardOutline: z.object({ x0: z.int(), y0: z.int(), x1: z.int(), y1: z.int() }).nullable() }),
}) })
const named = z.object({ name, token: z.string().min(1).max(64), units: boardUnit, match_count: z.literal(1),
  locatable: z.boolean(), locatable_count: z.int(), bbox: box.nullable() })
const component = named.extend({ type: z.literal('component'), position: point.nullable(),
  side: z.enum(['top', 'bottom']).nullable(), rotation: z.number().nullable(), footprint: z.string().min(1).max(255).nullable() })
const network = z.union([name, z.literal(''), z.null()]).transform(value => value || null)
const physical = z.object({ token: z.string().min(1).max(64), net: network, bbox: box, locked: z.boolean() })
const pin = physical.extend({ type: z.literal('pin'), pinRefdes: name.optional() })
const rows = {
  components: component, nets: named.extend({ type: z.literal('net') }), pins: pin,
  shapes: physical.extend({ type: z.literal('shape'), subclass: name }),
}
const objectsPage = z.object({ units: boardUnit, accuracy: boardAccuracy, unsupported_types: z.array(z.unknown()).length(0),
  total: z.int().nonnegative(), next_cursor: z.string().min(1).max(256).nullable(), objects: z.array(z.unknown()).max(20000) })
const namesPage = z.object({ offset: z.int().nonnegative(), total: z.int().nonnegative(), has_more: z.boolean(),
  objects: z.array(z.unknown()).max(pageSize) })
const lookup = object_type => ({ object_type, name: '*', match_mode: 'wildcard', offset: 0, limit: pageSize })
const list = type => ({ filter: { types: [type], nets: null }, region: { kind: 'all' }, view: 'physical',
  detail: 'summary', group_mode: 'member', locked: null, editable_only: false, selectable_only: false,
  page_size: pageSize, cursor: null, order: 'canonical', max_objects: 100000 })

/** Only these observational tools participate in the host's plan. */
export const snapshotTools = Object.freeze({
  design: 'ecad_design_inspect_v1', settings: 'design_setting_design_inspect_v1', alignment: 'get_auto_center_align_infos',
  components: 'design_findbyname_query_v1', nets: 'design_findbyname_query_v1', pins: 'ecad_objects_list_v1',
  shapes: 'ecad_objects_list_v1', children: 'ecad_objects_children_v1', outline: 'design_board_loops_inspect_v1',
})

/** @returns Initial calls for schema checks. Children always use the current component's real token. */
export function snapshotCalls() {
  return { design: {}, settings: {}, alignment: { label_layer: 'ASSEMBLY', side: 'TOP' },
    components: lookup('component'), nets: lookup('net'), pins: list('pin'), shapes: list('shape'),
    children: { token: 'sel-component-00000001' }, outline: {} }
}

/** Only capture-owned diagnostic codes may be returned to the caller. */
export class SnapshotEvidenceError extends Error {}

function check(ok, reason) {
  if (!ok) throw new SnapshotEvidenceError(reason)
}

function parse(schema, data, reason) {
  const result = schema.safeParse(data)
  check(result.success, reason)
  return result.data
}

async function* query(read, step, patch) {
  const data = await read(step, patch)
  yield step
  return data
}

const loopData = z.object({ units: boardUnit, accuracy: boardAccuracy,
  loops: z.array(z.array(z.array(z.number()).length(7)).min(1).max(4096)).min(1).max(4096) })

function outline(raw, units, accuracy) {
  const data = parse(loopData, raw, 'invalid_board_loops')
  check(data.units === units && data.accuracy === accuracy, 'board_settings_changed')
  let count = 0
  for (const loop of data.loops) {
    count += loop.length
    check(count <= 4096, 'snapshot_limit_exceeded')
    for (const [i, [x, y, u, v, angle, cx, cy]] of loop.entries()) {
      check(x !== u || y !== v, 'zero_length_edge')
      if (angle === 360) {
        check(loop.length === 1 && cx === x && cy === y, 'invalid_circle')
        continue
      }
      const next = loop[(i + 1) % loop.length]
      check(Math.abs(angle) < 360 && u === next[0] && v === next[1], 'open_outline')
      if (angle) {
        const rad = angle * Math.PI / 180
        const dx = x - cx, dy = y - cy
        check(Math.hypot(dx * Math.cos(rad) - dy * Math.sin(rad) + cx - u,
          dx * Math.sin(rad) + dy * Math.cos(rad) + cy - v) <= 10 ** -accuracy, 'invalid_arc')
      }
    }
  }
  return data.loops
}

async function* header(read, path, withOutline) {
  const design = (yield* query(read, 'design'))?.design
  check(designMatches(design, path), 'open_design_mismatch')
  const { unit: units, accuracy } = parse(settings, yield* query(read, 'settings'), 'invalid_board_settings')
  const result = parse(frame, yield* query(read, 'alignment'), 'invalid_outline_readback')
  const b = result.data.result.boardOutline
  check(!b || (b.x0 < b.x1 && b.y0 < b.y1), 'invalid_outline_readback')
  const scale = 10 ** accuracy
  let loops
  if (withOutline) {
    let raw
    try { raw = yield* query(read, 'outline') } catch (error) {
      // A denied or unavailable optional outline read leaves every inventory field intact; invalid loop data still fails.
      if (!['tool_denied_or_failed', 'tool_unavailable', 'query_failed'].includes(error?.capabilityReason)) throw error
    }
    if (raw !== undefined) loops = outline(raw, units, accuracy)
  }
  return { designName: design.name, units, accuracy,
    ...(loops === undefined ? {} : { loops }),
    placementBounds: b && [[b.x0 / scale, b.y0 / scale], [b.x1 / scale, b.y1 / scale]] }
}

function objectPage(raw, board) {
  const data = parse(objectsPage, raw, 'invalid_object_page')
  check(data.units === board.units && data.accuracy === board.accuracy, 'board_settings_changed')
  return data
}

async function* inventory(read, board, step) {
  const byName = step === 'components' || step === 'nets'
  const result = new Map(), names = new Set(), seen = new Set()
  const error = `invalid_${step}_inventory`
  const scale = 10 ** board.accuracy
  let total, cursor = null
  do {
    const offset = result.size
    const raw = yield* query(read, step, byName ? { offset } : { cursor })
    const page = byName ? parse(namesPage, raw, error) : objectPage(raw, board)
    total ??= page.total
    check(total <= limits[step], 'snapshot_limit_exceeded')
    check(total === page.total && page.objects.length <= pageSize, error)
    const more = offset + page.objects.length < total
    if (byName) {
      check(page.offset === offset && page.objects.length === Math.min(total - offset, pageSize)
        && page.has_more === more, error)
    } else {
      cursor = page.next_cursor
      check(offset + page.objects.length <= total && (cursor !== null) === more && !seen.has(cursor), error)
      check(!more || page.objects.length > 0, error)
      seen.add(cursor)
    }
    for (const item of page.objects) {
      const row = parse(rows[step], item, error)
      check(!result.has(row.token), error)
      if (byName) {
        check(!names.has(row.name) && row.units === board.units && row.locatable_count === Number(row.locatable), error)
        names.add(row.name)
      }
      if (step === 'components') {
        check(/^sel-component-\d{8}$/u.test(row.token), error)
        check(row.locatable ? row.position && row.side && row.rotation !== null && row.footprint && row.bbox
          : row.position === null, error)
        check(!row.position || row.position.every(v => Number.isSafeInteger(Math.round(v * scale))
          && Math.round(v * scale) / scale === v), error)
      }
      result.set(row.token, row)
    }
  } while (result.size < total)
  return result
}

/**
 * Yield once per successful read so the host can pause between calls. No editor call remains pending at a yield.
 * @param read - Current bound dispatcher accepting a step and an optional offset, cursor or component token.
 * @param designPath - Host-verified design path.
 * @returns A token-free snapshot after reconciling the two inventories; throws on incomplete or changed data.
 */
export async function* captureSteps(read, designPath, withOutline = false) {
  const board = yield* header(read, designPath, withOutline)
  const baseline = new Map()
  for (const step of Object.keys(rows)) baseline.set(step, yield* inventory(read, board, step))
  const nets = new Set(Array.from(baseline.get('nets').values(), row => row.name))
  const owners = new Set(Array.from(baseline.get('components').values(), row => row.name))
  const remaining = new Map(baseline.get('pins'))
  const batch = [...remaining.values()].some(pin => pin.pinRefdes !== undefined)
  const components = [], pins = [], shapes = []
  if (batch) {
    for (const { pinRefdes: refdes, net, bbox, locked } of remaining.values()) {
      check(owners.has(refdes), 'pin_ownership_mismatch')
      check(net === null || nets.has(net), 'unknown_net')
      pins.push({ refdes, net, bbox, locked })
    }
  }
  for (const { token, name, position, side, rotation, footprint, bbox, locatable } of baseline.get('components').values()) {
    components.push({ name, position, side, rotation, footprint, bbox, locatable })
    if (batch) continue
    const children = objectPage(yield* query(read, 'children', { token }), board)
    check(children.next_cursor === null && children.total === children.objects.length, 'incomplete_children')
    for (const child of children.objects) {
      check(typeof child?.type === 'string', 'invalid_child')
      if (child.type !== 'pin') continue
      const item = parse(pin, child, 'invalid_pin')
      check(isDeepStrictEqual(remaining.get(item.token), item), 'pin_ownership_mismatch')
      check(item.net === null || nets.has(item.net), 'unknown_net')
      remaining.delete(item.token)
      pins.push({ refdes: name, net: item.net, bbox: item.bbox, locked: item.locked })
    }
  }
  check(batch || remaining.size === 0, 'unassigned_pins')
  for (const { subclass, net, bbox, locked } of baseline.get('shapes').values()) {
    check(net === null || nets.has(net), 'unknown_net')
    shapes.push({ subclass, net, bbox, locked })
  }
  for (const [step, original] of baseline) {
    check(isDeepStrictEqual(original, yield* inventory(read, board, step)), 'snapshot_inventory_changed')
  }
  check(isDeepStrictEqual(board, yield* header(read, designPath, withOutline)), 'snapshot_header_changed')
  return { ...board, components, nets: [...nets], pins, shapes }
}

/**
 * @param read - Bound read dispatcher for a single uninterrupted capture.
 * @param designPath - Host-verified design path.
 * @returns The final snapshot, or rejects with the capture failure.
 */
export async function captureSnapshot(read, designPath, withOutline = false) {
  const steps = captureSteps(read, designPath, withOutline)
  let result
  do { result = await steps.next() } while (!result.done)
  return result.value
}
