/** Bipartite component/net incidence. Two-terminal crossings are hypotheses, never continuity claims. */
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0
const maxHops = 4

/**
 * @param components - Detached component rows from one validated capture.
 * @param pins - Detached pins with snapshot-local ownership, not physical pin numbers.
 * @param names - Exact net names, including nets with no known pins.
 * @returns Internal incidence indexes and bounded evidence queries. No pairwise clique expansion.
 */
export function circuitGraph(components, pins, names) {
  const byRef = new Map(components.map(component => [component.name, { component, pins: [], counts: new Map() }]))
  const countsByNet = new Map(names.map(name => [name, new Map()]))
  let noNetName = 0
  for (const pin of pins) {
    const entry = byRef.get(pin.refdes)
    entry.pins.push(pin)
    if (!pin.net) { noNetName++; continue }
    const counts = countsByNet.get(pin.net)
    const count = (counts.get(pin.refdes) ?? 0) + 1
    counts.set(pin.refdes, count)
    entry.counts.set(pin.net, count)
  }
  const nets = [], members = new Map()
  for (const [name, counts] of countsByNet) {
    nets.push({ name, memberCount: counts.size })
    members.set(name, Array.from(counts, ([refdes, pinCount]) => ({ refdes, pinCount })))
  }

  function branches(refdes, maxMembers) {
    const entry = byRef.get(refdes)
    const rows = []
    let excludedNetCount = 0
    for (const [net, sourcePins] of entry.counts) {
      const peers = members.get(net)
      if (peers.length > maxMembers) { excludedNetCount++; continue }
      for (const peer of peers) {
        if (peer.refdes !== refdes) rows.push({ net, refdes: peer.refdes, memberCount: peers.length,
          sourcePins, targetPins: peer.pinCount })
      }
    }
    rows.sort((a, b) => a.memberCount - b.memberCount || compare(a.net, b.net) || compare(a.refdes, b.refdes))
    return { rows, excludedNetCount }
  }

  // Expand each named net at most once. No implicit transfer through ICs, connectors or test points.
  function trace(refdes, target, name, maxMembers) {
    const first = byRef.get(refdes)
    if (name !== undefined && !first.counts.has(name)) return { status: 'net_not_on_source' }
    const queue = [{ from: refdes, steps: [] }], visited = new Set([refdes]), expanded = new Set()
    let excludedNetCount = 0
    for (const { from, steps } of queue) {
      const source = byRef.get(from)
      const choices = from === refdes && name !== undefined ? [name] : [...source.counts.keys()]
      choices.sort((a, b) => members.get(a).length - members.get(b).length || compare(a, b))
      for (const net of choices) {
        if (expanded.has(net)) continue
        expanded.add(net)
        const peers = members.get(net)
        if (peers.length > maxMembers) { excludedNetCount++; continue }
        for (const { refdes: to, pinCount } of peers.toSorted((a, b) => compare(a.refdes, b.refdes))) {
          if (visited.has(to)) continue
          const next = [...steps, { from, net, to, memberCount: peers.length, sourcePins: source.counts.get(net), targetPins: pinCount }]
          if (to === target) return { status: 'verified', steps: next }
          const other = byRef.get(to)
          if (next.length < maxHops && other.pins.length === 2 && other.counts.size === 2 && /^[RCL]\d+$/iu.test(to)) {
            visited.add(to)
            queue.push({ from: to, steps: next })
          }
        }
      }
    }
    return { status: 'no_path_in_scope', excludedNetCount }
  }

  function query(input, page) {
    const { operation, refdes, target, name, maxMembers } = input
    if (!byRef.has(refdes) || (operation === 'trace' && !byRef.has(target))) return { status: 'not_found' }
    if (maxMembers !== undefined && (!Number.isSafeInteger(maxMembers) || maxMembers < 2)) return { status: 'invalid_input' }
    const filter = { refdes, maxMembers: maxMembers ?? null }
    if (operation === 'branches') {
      const { rows, excludedNetCount } = branches(refdes, maxMembers ?? Infinity)
      const distinctPeers = new Set(rows.map(row => row.refdes)).size
      return page(rows, { ...filter, excludedNetCount, distinctPeers, scope: 'shared_net_incidence' })
    }
    if (refdes === target) return { status: 'invalid_input' }
    return { ...filter, target, firstNet: name ?? null, maxHops, scope: 'topology_only_two_pin_RCL',
      ...trace(refdes, target, name, maxMembers ?? Infinity) }
  }
  return { byRef, members, nets, noNetName, query }
}
