/** Snapshot-only role hypotheses. Names are evidence, not aliases, part numbers or layout permissions. */
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0
const guess = (role, reason) => ({ role, reason, assessment: 'candidate' })
const uncertain = (reason, conflict = false) => ({ role: 'unknown', reason, assessment: conflict ? 'conflict' : 'unresolved' })

function netHint(name, members) {
  const refs = members.get(name)
  if (!refs.length) return uncertain('no_members')
  const label = name.toUpperCase()
  if (/^(?:[ADP]?GND|VSS)(?:_(?:POWER|IN|OUT|EARTH\d*|[AD]|\d+))?$/u.test(label)) return guess('ground', 'reference_label')
  if (/^(?:VCC|VDD|AVDD|DVDD|VBAT|VIN|VOUT|[+-]?E?\d+(?:\.\d+)?V(?:\d+|[DA])?)(?:_(?:D|A|IN|OUT|\d+))?$/u.test(label)) {
    return guess('power', 'supply_label')
  }
  if (/(?:^|_)(?:SCLK|CLK\d*|CLOCK|OSCIN|OSCOUT|XTAL\d*|MCLK)$/u.test(label)) return guess('clock', 'clock_label')
  if (/(?:^|_)(?:N?RESET|RSTN?|RESET_IN|RESET_OUT)$/u.test(label)) return guess('reset', 'reset_label')
  if (/(?:^|_)(?:MOSI|MISO|SCSN|CSN?|SDA|SCL)_?$/u.test(label)) return guess('bus_signal', 'bus_label')
  if (/^AIN_(?:IN|OUT)/u.test(label)) return guess('analog_signal', 'analog_label')
  if (/(?:^|_)(?:INTN?|EN|PULSE|CHECK|LED\d*|SIG)(?:_OUT|_IN)?$/u.test(label)) return guess('control', 'control_label')
  if (/(?:^|_)(?:TX|RX|D)_?[PN]$/u.test(label)) {
    const mate = name.slice(0, -1) + ({ P: 'N', N: 'P', p: 'n', n: 'p' })[name.at(-1)]
    if (!members.has(mate)) return uncertain('missing_complement')
    const others = new Set(members.get(mate).map(m => m.refdes))
    const common = refs.filter(m => others.has(m.refdes)).length
    if (!common || refs.length < 2 || others.size < 2) return uncertain('pair_endpoints_unverified')
    return { ...guess('differential_candidate', 'complement_and_shared_endpoint'), mate, common }
  }
  return uncertain('no_semantic_label')
}

const twoPin = new Map([['R','resistor'], ['C','capacitor'], ['CT','capacitor'], ['L','inductor'],
  ['D','diode'], ['DZ','diode'], ['F','fuse'], ['FB','ferrite_bead']])

function componentHint(refdes, footprint, pinCount, netRoles) {
  const prefix = /^([A-Z]+)\d+$/iu.exec(refdes)?.[1].toUpperCase()
  const fp = footprint?.toUpperCase() ?? ''
  if (!pinCount) return uncertain('no_pins')
  const packageRole = /^([RCL])\d{4}$/u.exec(fp)?.[1]
  if (packageRole && prefix && twoPin.get(packageRole) !== twoPin.get(prefix)) return uncertain('package_prefix_mismatch', true)
  if (prefix === 'TP') return pinCount === 1 ? guess('test_point', 'test_prefix_single_pin') : uncertain('test_point_pin_count', true)
  if (prefix === 'H' && fp.includes('HOLE')) return guess('mounting_hole', 'hole_footprint')
  if (pinCount > 2 && (['J', 'P', 'CN'].includes(prefix) || /^RJ\d/u.test(fp))) return guess('connector', 'connector_marking_multi_pin')
  if (prefix === 'L' && pinCount > 2) return guess('multi_pin_magnetic', 'multi_pin_L_not_simple_inductor')
  if (prefix === 'CM' && pinCount === 4) return guess('common_mode_candidate', 'four_pin_CM')
  if (twoPin.has(prefix)) {
    if (pinCount !== 2) return uncertain('two_pin_pattern_mismatch', true)
    if (prefix === 'R' && netRoles.includes('power') && netRoles.includes('ground')) {
      return guess('resistive_or_protection', 'rail_shunt_requires_part_value')
    }
    if (prefix === 'D' && fp.includes('LED')) return guess('led', 'led_footprint')
    return guess(twoPin.get(prefix), 'reference_prefix_and_two_pins')
  }
  if (prefix === 'U' && pinCount >= 3) {
    if (netRoles.includes('bus_signal') && netRoles.includes('differential_candidate') && /W5500/u.test(fp)) {
      return guess('ethernet_controller', 'W5500_package_bus_and_pairs')
    }
    if (netRoles.filter(r => r === 'power').length >= 2 && netRoles.includes('ground')
      && /^(?:VRB[_-]|SOT-?223)/u.test(fp)) return guess('power_conversion', 'multiple_rails_and_package')
    return guess('ic_or_module', 'multi_pin_U')
  }
  return uncertain('insufficient_type_evidence')
}

function clockLink(graph, names, nets) {
  for (const net of names) {
    const members = graph.members.get(net)
    if (members.length > 4 || nets.lookup.get(net).role !== 'unknown') continue
    for (const { refdes } of members.toSorted((a,b) => compare(a.refdes,b.refdes))) {
      const other = graph.byRef.get(refdes)
      if (!/^R\d+$/iu.test(refdes) || other.pins.length !== 2 || other.counts.size !== 2) continue
      const clock = [...other.counts.keys()].find(n => nets.lookup.get(n).role === 'clock')
      if (clock && graph.members.get(clock).length > 1) return { net, refdes, clock }
    }
  }
}

function indexed(rows, key) {
  const counts = new Map()
  for (const row of rows) counts.set(row.role, (counts.get(row.role) ?? 0) + 1)
  rows.sort((a, b) => compare(a[key], b[key]))
  const lookup = new Map(rows.map(row => [row[key], row]))
  return { rows, lookup, distribution: Object.fromEntries([...counts].sort(([a], [b]) => compare(a,b))) }
}

/**
 * @param graph - Validated incidence tables from one PCB snapshot.
 * @returns Internal role indexes and a paged query. No physical pin identities or electrical directions.
 */
export function circuitRoles(graph) {
  const nets = indexed(Array.from(graph.members, ([name, members]) => ({ name, memberCount: members.length,
    pinCount: members.reduce((sum, m) => sum + m.pinCount, 0), ...netHint(name, graph.members) })), 'name')
  const buckets = new Map(), components = []
  for (const [refdes, { component, counts, pins }] of graph.byRef) {
    const footprint = component.footprint ?? null
    const names = [...counts.keys()].sort()
    const roles = names.map(n => nets.lookup.get(n).role)
    const pinCount = pins.length
    const row = { refdes, footprint, pinCount, netCount: names.length, unnamedPins: pins.filter(p => !p.net).length,
      nets: names.slice(0, 8), ...componentHint(refdes, footprint, pinCount, roles) }
    if (row.role === 'ic_or_module' && pinCount === 4 && roles.includes('power') && roles.includes('ground')) {
      const via = clockLink(graph, names, nets)
      if (via) Object.assign(row, guess('clock_related', 'series_link_to_clock'), { via })
    }
    if (row.role === 'capacitor' && names.length === 2) {
      if (roles.includes('power') && roles.includes('ground')) row.context = 'rail_to_reference'
      if (footprint) {
        const key = JSON.stringify([footprint, names])
        if (!buckets.has(key)) buckets.set(key, [])
        buckets.get(key).push(row)
      }
    }
    components.push(row)
  }
  for (const group of buckets.values()) for (const row of group) row.equivalentCount = group.length
  const parts = indexed(components, 'refdes')
  function query(input, page) {
    const component = input.operation === 'componentRoles'
    const table = component ? parts : nets
    const selector = component ? input.refdes : input.name
    const scope = 'role_hypotheses_only'
    if (selector === undefined) return page(table.rows, { scope, distribution: table.distribution })
    const row = table.lookup.get(selector)
    return row ? page([row], { scope }) : { status: 'not_found', scope }
  }
  return { parts: parts.lookup, nets: nets.lookup, query }
}
