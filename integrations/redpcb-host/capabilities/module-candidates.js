/** Evidence for reviewing one-hop functional neighborhoods, independent of placement. */
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0
const primary = new Set(['power_conversion', 'ethernet_controller'])
const secondary = new Set(['clock_related', 'ic_or_module', 'multi_pin_magnetic', 'common_mode_candidate'])
const localLimit = 8
const scope = 'one_hop_candidates_only'

function kind(net) {
  if (net.role === 'ground' || net.role === 'power') return 'rail'
  return net.memberCount > localLimit ? 'broad' : 'local'
}

function anchorRow(part, entry, nets) {
  if (part.assessment !== 'candidate' || part.netCount < 2 || part.pinCount < 3) return
  const priority = primary.has(part.role) ? 'primary' : secondary.has(part.role) ? 'secondary'
    : part.role === 'connector' ? 'interface' : undefined
  if (!priority) return
  const counts = { local: 0, broad: 0, rail: 0 }
  for (const name of entry.counts.keys()) {
    const net = nets.get(name)
    if (net.memberCount > 1) counts[kind(net)]++
  }
  if (!counts.local && !counts.rail) return
  return { refdes: part.refdes, role: part.role, reason: part.reason, priority,
    localNets: counts.local, broadNets: counts.broad, railNets: counts.rail, unnamedPins: part.unnamedPins }
}

/**
 * @param graph - Validated snapshot incidence tables, with exact net names.
 * @param roles - Detached component and network role indexes for that graph.
 * @returns A paged anchor or module query. Supply-only evidence never assigns a component exclusively.
 */
export function moduleCandidates(graph, roles) {
  const anchors = new Map()
  for (const part of roles.parts.values()) {
    const anchor = anchorRow(part, graph.byRef.get(part.refdes), roles.nets)
    if (anchor) anchors.set(anchor.refdes, anchor)
  }
  const rank = { primary: 0, secondary: 1, interface: 2 }
  const sorted = [...anchors.values()].sort((a,b) => rank[a.priority] - rank[b.priority]
    || b.localNets - a.localNets || compare(a.refdes,b.refdes))
  const localAnchors = new Map()
  for (const [net, rows] of graph.members) {
    if (kind(roles.nets.get(net)) === 'local') {
      localAnchors.set(net, rows.map(row => row.refdes).filter(ref => anchors.has(ref)))
    }
  }

  function neighborhood(anchor) {
    const own = graph.byRef.get(anchor.refdes).counts
    const candidates = new Set()
    for (const net of own.keys()) {
      if (kind(roles.nets.get(net)) === 'broad') continue
      for (const { refdes } of graph.members.get(net)) if (refdes !== anchor.refdes) candidates.add(refdes)
    }
    const rows = []
    for (const refdes of [...candidates].sort()) {
      const part = roles.parts.get(refdes)
      const entry = graph.byRef.get(refdes)
      const evidence = [], related = new Set(), links = []
      for (const net of [...entry.counts.keys()].sort()) {
        const pins = entry.counts.get(net)
        const info = roles.nets.get(net)
        for (const other of localAnchors.get(net) ?? []) {
          if (other !== refdes && other !== anchor.refdes) {
            related.add(other)
            links.push({ anchor: other, net })
          }
        }
        if (own.has(net) && kind(info) !== 'broad') {
          evidence.push({ net, role: info.role, memberCount: info.memberCount, anchorPins: own.get(net), pins })
        }
      }
      const local = evidence.some(e => localAnchors.has(e.net))
      // Both ends of the same rail pair are necessary; a shared ground alone is not a candidate.
      const pair = part.pinCount === 2 && evidence.length === 2 && evidence.some(e => e.role === 'power')
        && evidence.some(e => e.role === 'ground')
      if (!local && !pair) continue
      let relation
      if (anchors.has(refdes)) relation = 'boundary'
      else if (part.assessment !== 'candidate' || part.unnamedPins) relation = 'unresolved'
      else if (pair) relation = 'rail_ambiguous'
      else if (part.role === 'test_point') relation = 'test_point'
      else if (related.size) relation = 'shared'
      else if (part.pinCount === 2 && part.netCount === 2) relation = 'local_candidate'
      else relation = 'unresolved'
      const sections = pair ? ['supply'] : [...new Set(evidence.filter(e => localAnchors.has(e.net)).map(e => e.role))].sort()
      links.sort((a,b) => compare(a.anchor,b.anchor) || compare(a.net,b.net))
      rows.push({ refdes, role: part.role, relation, sections, unnamedPins: part.unnamedPins,
        evidence: evidence.slice(0, 8), evidenceCount: evidence.length, links: links.slice(0, 8), linkCount: links.length,
        otherAnchors: [...related].sort().slice(0, 8), otherAnchorCount: related.size })
    }
    return rows
  }

  function verify(anchor, rows, claims) {
    const byPeer = new Map(rows.map(row => [row.refdes, row]))
    const items = claims.map(({ peer, net, other, viaNet }, index) => {
      const rejected = reason => ({ index, supported: false, reason })
      const row = byPeer.get(peer)
      if (!row) return rejected('not_in_module')
      const source = graph.byRef.get(anchor.refdes).counts
      const middle = graph.byRef.get(peer).counts
      if (!source.has(net) || !middle.has(net) || kind(roles.nets.get(net)) === 'broad') return rejected('direct_net_mismatch')
      if (other !== undefined && (other === peer || other === anchor.refdes || net === viaNet
        || !middle.has(viaNet) || !localAnchors.get(viaNet)?.includes(other))) return rejected('other_anchor_mismatch')
      return { index, supported: true, relation: row.relation, netRole: roles.nets.get(net).role }
    })
    return { status: items.every(i => i.supported) ? 'verified' : 'rejected', refdes: anchor.refdes,
      scope: 'module_incidence_only', functionVerified: false, items }
  }

  return ({ operation, refdes, offset = 0, claims }, page) => {
    if (operation === 'anchors') return page(sorted, { scope, localLimit, reviewedComponents: graph.byRef.size })
    const anchor = anchors.get(refdes)
    if (!anchor) return { scope, status: graph.byRef.has(refdes) ? 'not_anchor' : 'not_found' }
    const rows = neighborhood(anchor)
    if (operation === 'checkEvidence') return verify(anchor, rows, claims)
    const distribution = {}, sections = {}
    for (const row of rows) {
      distribution[row.relation] = (distribution[row.relation] ?? 0) + 1
      for (const section of row.sections) sections[section] = (sections[section] ?? 0) + 1
    }
    if (operation !== 'brief') return page(rows, { scope, localLimit, anchor, distribution, sections })
    // Show an example of each available relation before filling the rest of the first page.
    const order = ['shared', 'local_candidate', 'boundary', 'unresolved', 'rail_ambiguous', 'test_point']
    const groups = Map.groupBy(rows, row => row.relation)
    const ordered = Array.from({ length: rows.length }, (_, i) => order.map(k => groups.get(k)?.[i]).filter(Boolean)).flat()
    const part = roles.parts.get(refdes)
    const items = ordered.slice(offset, offset + 8).map(row => {
      const nets = row.evidence.toSorted((a,b) => a.memberCount - b.memberCount).slice(0, 3).map(e => e.net)
      const links = row.links.filter(l => !nets.includes(l.net) && row.relation === 'shared').slice(0, 2).map(l => [l.net, l.anchor])
      return { peer: row.refdes, role: row.role, relation: row.relation, nets, links,
        ...(row.evidenceCount > nets.length || row.linkCount > links.length ? { truncated: true } : {}) }
    })
    return structuredClone({ status: 'verified', scope: 'hypotheses_only',
      anchor: { ...anchor, footprint: part.footprint, pinCount: part.pinCount }, distribution, sections,
      total: rows.length, offset, nextOffset: offset + items.length < rows.length ? offset + items.length : null, items })
  }
}
