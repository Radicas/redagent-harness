/** Read-only indexes over one validated PCB capture. No editor handles or live queries. */
import { circuitGraph } from './circuit-graph.js'
import { circuitRoles } from './circuit-roles.js'
import { evidenceReport } from './evidence-report.js'
import { moduleCandidates } from './module-candidates.js'
import { repeatedBranches } from './repeated-branches.js'
import { layoutGroups } from './layout-groups.js'

const pageSize = 20
const point = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)
const validBox = b => Array.isArray(b) && b.length === 2 && b.every(point)
  && b[0][0] <= b[1][0] && b[0][1] <= b[1][1]
const copyBox = b => validBox(b) ? [b[0].slice(), b[1].slice()] : null
const intersects = ([a, b], [c, d]) => a[0] <= d[0] && a[1] <= d[1] && b[0] >= c[0] && b[1] >= c[1]

/**
 * @param data - One validated capture with unique reference designators and net names.
 * @param schematic - Optional logical drawing evidence for the same capture.
 * @returns A synchronous query over detached fields, with at most 20 rows per response.
 */
export function indexSnapshot(data, schematic) {
  const { designName, units, accuracy } = data
  const meta = { designName, units, accuracy, snapshotAtomic: false }
  const components = data.components.map(({ name, position, side, rotation, footprint, bbox, locatable }) =>
    ({ name, position: position?.slice() ?? null, side, rotation, footprint, bbox: copyBox(bbox), locatable }))
  const pins = data.pins.map(({ refdes, net, bbox, locked }) => ({ refdes, net, bbox: copyBox(bbox), locked }))
  const shapes = data.shapes.map(({ subclass, net, bbox, locked }) => ({ subclass, net, bbox: copyBox(bbox), locked }))
  const graph = circuitGraph(components, pins, data.nets)
  let roles, modules, groups
  const { byRef, members, nets, noNetName } = graph
  const edges = data.loops?.flatMap((loop, ring) => loop.map(edge => ({ ring, edge: edge.slice() })))
  const summary = { boardLoops: data.loops?.length ?? null, placementBounds: copyBox(data.placementBounds), components: components.length, nets: nets.length, pins: pins.length,
    shapes: shapes.length, noNetName }

  return function query(input) {
    const { operation, offset = 0, name, refdes, box } = input ?? {}
    const invalid = { ...meta, status: 'invalid_input' }
    const missing = { ...meta, status: 'not_found' }
    const result = { ...meta, status: 'verified' }
    if (!Number.isSafeInteger(offset) || offset < 0) return invalid
    const respond = (items, total, extra) => structuredClone({ ...result, ...extra, total, offset,
      nextOffset: offset + pageSize < total ? offset + pageSize : null, items })
    const page = (rows, extra) => respond(rows.slice(offset, offset + pageSize), rows.length, extra)

    if (operation === 'summary') return structuredClone({ ...result, ...summary })
    if (operation === 'layoutGroups') {
      roles ??= circuitRoles(graph)
      modules ??= moduleCandidates(graph, roles)
      groups ??= layoutGroups(graph, roles, modules, schematic)
      const { items, ...stats } = groups
      if (refdes === undefined) return page(items, stats)
      const row = items.find(item => item.refdes === refdes)
      return row ? page([row], stats) : missing
    }
    if (operation === 'componentRoles' || operation === 'netRoles') {
      roles ??= circuitRoles(graph)
      return { ...meta, ...roles.query(input, page) }
    }
    if (operation === 'reportEvidence') {
      roles ??= circuitRoles(graph)
      modules ??= moduleCandidates(graph, roles)
      return { ...meta, ...evidenceReport(input.reportClaims, request => modules(request, page)) }
    }
    if (['anchors', 'module', 'brief', 'checkEvidence'].includes(operation)) {
      roles ??= circuitRoles(graph)
      modules ??= moduleCandidates(graph, roles)
      return { ...meta, ...modules(input, page) }
    }
    if (operation === 'repeats') {
      const { maxMembers } = input
      if (!Number.isInteger(maxMembers) || maxMembers < 2 || maxMembers > 32) return invalid
      const { items, ...stats } = repeatedBranches(graph, maxMembers)
      return structuredClone({ ...result, ...stats, scope: 'local_topology_candidates', maxMembers,
        total: items.length, offset, nextOffset: offset + 2 < items.length ? offset + 2 : null, items: items.slice(offset, offset + 2) })
    }
    if (operation === 'branches' || operation === 'trace') return { ...meta, ...graph.query(input, page) }
    if (operation === 'outline') return edges ? page(edges, { scope: 'outer_and_cutouts_only' }) : { ...meta, status: 'unavailable', reason: 'outline_not_captured' }
    if (operation === 'components') return page(components)
    if (operation === 'nets') return page(nets)
    if (operation === 'net') {
      const refs = members.get(name)
      if (!refs) return missing
      return page(refs, { name })
    }
    if (operation === 'component' || operation === 'neighbors') {
      const entry = byRef.get(refdes)
      if (!entry) return missing
      if (operation === 'component') return page(entry.pins, { component: entry.component })
      const peers = new Map()
      for (const net of entry.counts.keys()) {
        for (const { refdes: other } of members.get(net)) {
          if (other !== refdes) peers.set(other, (peers.get(other) ?? 0) + 1)
        }
      }
      const hits = []
      let index = 0
      for (const [refdes, sharedNetCount] of peers) {
        if (index++ >= offset) hits.push({ refdes, sharedNetCount })
        if (hits.length === pageSize) break
      }
      return respond(hits, peers.size, { refdes, scope: 'shared_nets_only' })
    }
    if (operation === 'region') {
      if (!validBox(box)) return invalid
      const hits = []
      let unchecked = 0, total = 0
      for (const [kind, rows] of [['component', components], ['pin', pins], ['shape', shapes]]) {
        for (const row of rows) {
          if (!validBox(row.bbox)) unchecked++
          else if (intersects(row.bbox, box)) {
            if (total >= offset && hits.length < pageSize) hits.push({ kind, ...row })
            total++
          }
        }
      }
      return respond(hits, total, { box, unchecked, scope: 'aabb_intersection_only' })
    }
    return invalid
  }
}
