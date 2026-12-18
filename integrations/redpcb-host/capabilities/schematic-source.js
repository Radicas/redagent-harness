/** Host-owned Capture sources. No paths are accepted from model calls. */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join, win32 } from 'node:path'
import { z } from 'zod'
import { alignSchematic } from './schematic-alignment.js'

const absolute = z.string().regex(/^[a-z]:[\\/]/i)
const routes = z.array(z.strictObject({ designPath: absolute, placements: absolute, netlistDir: absolute }))
const key = path => win32.normalize(path).toLowerCase()

/**
 * @param config - Explicit per-design file mapping from the Host profile.
 * @returns A reader for the exact bound design, or no data for an unmapped board.
 */
export function schematicReader(config) {
  const sources = new Map()
  for (const route of routes.parse(config)) {
    const id = key(route.designPath)
    if (sources.has(id)) throw new Error('Duplicate RedPCB schematic mapping')
    sources.set(id, route)
  }
  return async designPath => {
    const route = sources.get(key(designPath))
    if (!route) return
    const load = async path => new TextDecoder('utf-8', { fatal: true }).decode(await readFile(path))
    const netlist = name => load(join(route.netlistDir, name))
    const [placements, parts, chips, nets, log] = await Promise.all([
      load(route.placements), netlist('pstxprt.dat'), netlist('pstchip.dat'), netlist('pstxnet.dat'),
      netlist('netlist.log').catch(error => { if (error.code !== 'ENOENT') throw error; return '' }),
    ])
    return { placements, parts, chips, nets, log }
  }
}

/**
 * @param read - Profile reader for the bound board.
 * @param path - Verified design path.
 * @param board - Complete PCB snapshot.
 * @returns A capture-scoped query that reports conflicts without assigning ownership.
 */
export async function schematicEvidence(read, path, board) {
  const files = await read(path)
  if (!files) return
  const digest = createHash('sha256').update(JSON.stringify(files)).digest('hex')
  const data = alignSchematic(files, board)
  const mismatch = data.conflicts.some(row => row.issues.some(issue =>
    ['network_mismatch', 'incomplete_pins', 'footprint_mismatch', 'missing_part', 'missing_pcb'].includes(issue))
    && !(row.issues.includes('missing_part') && row.issues.includes('missing_pcb')))
  const summary = { status: mismatch ? 'alignment_failed' : 'available', digest, logChecked: data.logChecked,
    unmatchedWarnings: data.unmatchedWarnings.length, conflictCount: data.conflicts.length, conflicts: data.conflicts.slice(0, 10).map(({ ref, issues }) => ({ ref, issues })) }
  return { digest, query({ operation, refdes, offset = 0 }) {
    if (operation === 'summary' || mismatch) return summary
    const row = data.profile(refdes)
    if (!row?.component) return { status: 'unavailable' }
    const { placement, pins, issues, component } = row
    const nearby = []
    if (placement && !issues.includes('page_mismatch')) {
      const nets = new Set(pins.map(pin => pin.net).filter(Boolean))
      for (const peer of data.profiles) {
        const other = peer.placement
        if (peer === row || peer.status !== 'aligned' || other?.page !== placement.page || other.sheet !== placement.sheet) continue
        const shared = [...new Set(peer.pins.map(pin => pin.net).filter(net => nets.has(net)))]
        if (shared.length) nearby.push({ ref: peer.ref, x: other.x, y: other.y, shared: shared.slice(0, 4),
          distance: Math.hypot(other.x - placement.x, other.y - placement.y) })
      }
      nearby.sort((a, b) => a.distance - b.distance || a.ref.localeCompare(b.ref))
    }
    return { status: row.status, ...component, placement: placement ?? null, issues, logChecked: data.logChecked,
      logicalPins: pins.slice(offset, offset + 20), nextPinOffset: offset + 20 < pins.length ? offset + 20 : null,
      nearby: nearby.slice(0, 8), scope: 'schematic_only_not_pad_mapping_or_ownership' }
  } }
}
