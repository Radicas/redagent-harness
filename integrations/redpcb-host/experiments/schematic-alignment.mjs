/** Offline reader for single-section Capture PST exports and unquoted Export Placement rows. */
import { isDeepStrictEqual } from 'node:util'

function requireField(value, field) {
  if (!value) throw new Error(`Invalid or missing ${field}`)
  return value
}
function add(map, key, value) {
  if (map.has(key)) throw new Error(`Ambiguous record: ${key}`)
  map.set(key, value)
}
function blocks(text, marker) {
  const rows = text.split(marker).slice(1)
  requireField(rows.length, marker.source)
  return rows
}
function parsePlacements(text) {
  const result = new Map()
  const rows = text.split(/^Item,Reference,Part,SchematicName,Sheet,Library,X,Y\s*$/m)
  requireField(rows.length === 2, 'placement header')
  for (const line of rows[1].split('\n')) {
    if (/^[\s_]*$/.test(line)) continue
    const fields = line.split(',').map(v => v.trim())
    const [index, ref, value, page, sheet, , x, y] = fields
    requireField(fields.length === 8 && /^\d+$/.test(index) && ref && value && page && /^\d+$/.test(sheet)
      && x && y && Number.isFinite(+x) && Number.isFinite(+y), `placement row ${index}`)
    add(result, ref, { value, page, sheet: +sheet, x: +x, y: +y })
  }
  requireField(result.size, 'placements')
  return result
}
function parseParts(text) {
  const result = new Map()
  for (const row of blocks(text, /^PART_NAME[ \t]*\n/gm)) {
    const [, ref, key, instance] = requireField(row.match(/^\s*(\S+) '([^']+)':;\s+SECTION_NUMBER 1\s+'([^']+)':/), 'part')
    requireField(row.match(/^SECTION_NUMBER/gm)?.length === 1, `single section for ${ref}`)
    const [, path, page] = requireField(row.match(/P_PATH='([^']+?:(page\d+)_ins[^']+)'/i), `page for ${ref}`)
    add(result, ref, { key, instance, path, page: page.toUpperCase() })
  }
  return result
}
function parseChips(text) {
  const result = new Map()
  for (const row of blocks(text, /^primitive /gm)) {
    const key = requireField(row.match(/^'([^']+)';/)?.[1], 'primitive')
    const pins = new Map()
    for (const [, name, number, use] of row.matchAll(/'([^']+)':\s+PIN_NUMBER='\((\w+)\)';(?:\s+PINUSE='([^']+)';)?/g)) {
      add(pins, number, { name, use: use ?? null })
    }
    requireField(pins.size === (row.match(/PIN_NUMBER=/g) ?? []).length && row.includes('end_primitive;'), key)
    const part = requireField(row.match(/PART_NAME='([^']+)'/)?.[1], `part name for ${key}`)
    const footprint = requireField(row.match(/JEDEC_TYPE='([^']+)'/)?.[1], `package for ${key}`)
    const value = requireField(row.match(/\bVALUE='([^']+)'/)?.[1], `value for ${key}`)
    add(result, key, { part, footprint, value, pins })
  }
  return result
}
function parseNets(text, parts, chips) {
  const nets = new Set()
  for (const row of blocks(text, /^NET_NAME[ \t]*\n/gm)) {
    const net = requireField(row.match(/^'([^']+)'/)?.[1], 'net name')
    requireField(!nets.has(net), `unique net ${net}`)
    nets.add(net)
    for (const node of blocks(row, /^NODE_NAME[ \t]+/gm)) {
      const [, ref, number, instance, name] = requireField(node.match(/^(\S+)\s+(\S+)\s+'([^']+)':\s+'([^']+)':;/), `node on ${net}`)
      const part = requireField(parts.get(ref), ref)
      const pin = chips.get(part.key)?.pins.get(number)
      requireField(part.instance === instance && pin?.name === name, `pin identity ${ref}.${number}`)
      add(part.nodes, number, { number, ...pin, net: net === 'NC' ? null : net })
    }
  }
}
const names = pins => pins.map(pin => pin.net).sort((a, b) => (a ?? '').localeCompare(b ?? ''))

function markElectricalConflicts(log, parts) {
  const unmatched = []
  for (const [index, text] of log.split('\n').entries()) {
    if (!text.includes('WARNING(ORCAP-36038)')) continue
    const match = text.match(/WARNING\(ORCAP-36038\): "No_connect" property on Pin "([^".]+)\.([^".]+)" ignored for ([^:]+): .*Connecting pin to net "([^"]+)"\./)
    const [, ref, number, owner, reportedNet] = match ?? []
    const pin = parts.get(ref)?.nodes.get(number)
    const evidence = { code: 'ORCAP-36038', line: index + 1, reportedNet }
    if (!pin || ref !== owner || pin.net !== reportedNet || pin.conflict) {
      unmatched.push({ ...evidence, ref, number })
      continue
    }
    pin.conflict = { label: '电气设计冲突', ...evidence }
  }
  return unmatched
}

/**
 * Join one export set to a validated historical PCB capture. NC means unconnected in this export dialect.
 * @param files - UTF-8 placements, parts, chips, nets and optional export log from one design.
 * @param board - Validated PCB components and pin incidences; no pad numbers are inferred.
 * @returns Per-reference evidence, differences, and a design BOM grouped by primitive.
 */
export function alignSchematic(files, board) {
  const source = key => files[key].replace(/^\uFEFF/, '').replaceAll('\r\n', '\n')
  const placements = parsePlacements(source('placements'))
  const parts = parseParts(source('parts'))
  const chips = parseChips(source('chips'))
  for (const part of parts.values()) part.nodes = new Map()
  parseNets(source('nets'), parts, chips)
  const logChecked = Boolean(files.log?.trim())
  const unmatchedWarnings = logChecked ? markElectricalConflicts(source('log'), parts) : []
  const pcb = new Map()
  for (const { name, footprint } of board.components) add(pcb, name, { footprint, pins: [] })
  for (const { refdes, net } of board.pins) requireField(pcb.get(refdes), refdes).pins.push({ net })
  const groups = new Map(), profiles = new Map()
  for (const ref of new Set([...parts.keys(), ...placements.keys(), ...pcb.keys()])) {
    const part = parts.get(ref), placement = placements.get(ref), physical = pcb.get(ref)
    const issues = []
    if (!part) issues.push('missing_part')
    if (!placement) issues.push('missing_placement')
    if (!physical) issues.push('missing_pcb')
    const pins = part ? [...part.nodes.values()] : []
    let component
    if (part) {
      const chip = requireField(chips.get(part.key), part.key)
      component = { libraryPart: chip.part, designValue: chip.value, footprint: chip.footprint }
      if (!groups.has(part.key)) groups.set(part.key, { ...component, references: [] })
      groups.get(part.key).references.push(ref)
      if (pins.length !== chip.pins.size) issues.push('incomplete_pins')
      if (placement && placement.page.split('/').at(-1).toUpperCase() !== part.page) issues.push('page_mismatch')
      if (placement && placement.value.toUpperCase() !== chip.value.toUpperCase()) issues.push('value_mismatch')
      if (physical && physical.footprint?.toUpperCase() !== chip.footprint.toUpperCase()) issues.push('footprint_mismatch')
      if (physical && !isDeepStrictEqual(names(pins), names(physical.pins))) issues.push('network_mismatch')
    }
    const electrical = pins.filter(pin => pin.conflict).map(pin => ({ number: pin.number, ...pin.conflict }))
    if (electrical.length) issues.push('electrical_design_conflict')
    const status = !part || !physical ? 'pending' : issues.length ? 'conflict' : 'aligned'
    profiles.set(ref, { ref, placement, component, path: part?.path, pins, pcbFootprint: physical?.footprint, pcbNets: physical && names(physical.pins), issues, status, electrical })
  }
  const conflicts = [...profiles.values()].filter(row => row.issues.length).map(({ ref, issues, status, electrical }) => ({ ref, issues, status, electrical }))
  const bom = [...groups.values()].map(row => ({ ...row, quantity: row.references.length }))
  return { profile: ref => profiles.get(ref), profiles: [...profiles.values()], conflicts, bom, logChecked, unmatchedWarnings }
}
