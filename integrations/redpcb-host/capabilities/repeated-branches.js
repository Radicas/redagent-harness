/** Compare bounded one-hop incidence patterns, never coordinates, net spelling or reference prefixes. */
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0
const maxBranches = 8
const maxEdges = 32

function candidate(graph, anchor, entry, maxMembers, skipped) {
  const reject = reason => { skipped[reason]++; return null }
  if (!entry.component.footprint || entry.pins.some(pin => !pin.net)) return reject('incomplete')
  if (entry.counts.size > maxEdges) return reject('overBudget')
  const branches = [], excluded = [], peers = new Map()
  let edges = 0
  for (const [net, sourcePins] of entry.counts) {
    const members = graph.members.get(net)
    if (members.length > maxMembers) {
      excluded.push({ net, memberCount: members.length })
      continue
    }
    if (members.length < 2) continue
    edges += members.length - 1
    if (branches.length >= maxBranches || edges > maxEdges) return reject('overBudget')
    const rows = members.filter(p => p.refdes !== anchor).sort((a, b) => compare(a.refdes, b.refdes))
    const labels = []
    for (const { refdes, pinCount } of rows) {
      const peer = graph.byRef.get(refdes)
      if (!peer.component.footprint) return reject('incomplete')
      const label = [peer.component.footprint, peer.pins.length, peer.counts.size]
      labels.push(JSON.stringify([label, pinCount]))
      if (!peers.has(refdes)) peers.set(refdes, { label, contacts: new Map() })
      peers.get(refdes).contacts.set(net, pinCount)
    }
    branches.push({ net, sourcePins, peers: rows, key: JSON.stringify([sourcePins, labels.sort()]) })
  }
  if (branches.length < 2 || peers.size < 2) return reject('insufficient')
  branches.sort((a, b) => compare(a.key, b.key))
  // Equal branch labels leave no unique correspondence. Abstain rather than tie-break by name.
  if (branches.some((b, i) => i && b.key === branches[i - 1].key)) return reject('ambiguous')
  const incidence = Array.from(peers.values(), ({ label, contacts }) =>
    JSON.stringify([label, branches.map(b => contacts.get(b.net) ?? 0)])).sort()
  excluded.sort((a, b) => compare(a.net, b.net))
  const signature = JSON.stringify([entry.component.footprint, entry.pins.length, entry.counts.size,
    branches.map(b => b.sourcePins), incidence])
  return { anchor, signature, excluded, branches: branches.map(({ key, ...branch }) => branch), peers: [...peers.keys()].sort() }
}

/**
 * @param graph - The snapshot's validated component and net indexes.
 * @param maxMembers - Caller-selected upper bound on distinct references per local net.
 * @returns Proposed sibling channels and evidence, grouped only within this comparison scope.
 */
export function repeatedBranches(graph, maxMembers) {
  const buckets = new Map(), items = []
  const skipped = { incomplete: 0, insufficient: 0, overBudget: 0, ambiguous: 0, conflicting: 0 }
  let anchors = 0, families = 0
  for (const [ref, entry] of graph.byRef) {
    if (entry.pins.length < 3) continue
    anchors++
    const row = candidate(graph, ref, entry, maxMembers, skipped)
    if (!row) continue
    if (!buckets.has(row.signature)) buckets.set(row.signature, [])
    buckets.get(row.signature).push(row)
  }
  for (const key of [...buckets.keys()].sort()) {
    const rows = buckets.get(key)
    if (rows.length < 2) continue
    const nets = new Set(), counts = new Map(), sources = new Set(rows.map(r => r.anchor))
    let conflict = false
    for (const row of rows) {
      for (const { net } of row.branches) {
        if (nets.has(net)) conflict = true
        nets.add(net)
      }
      for (const ref of row.peers) {
        const count = (counts.get(ref) ?? 0) + 1
        counts.set(ref, count)
        if (sources.has(ref) || (count > 1 && graph.byRef.get(ref).pins.length <= 2)) conflict = true
      }
    }
    if (conflict) { skipped.conflicting += rows.length; continue }
    families++
    for (const { anchor, peers, branches, excluded } of rows.sort((a, b) => compare(a.anchor, b.anchor))) {
      const local = [], shared = [], singlePin = [], boundary = []
      for (const ref of peers) {
        const size = graph.byRef.get(ref).pins.length
        if (counts.get(ref) > 1) shared.push(ref)
        else if (size === 1) singlePin.push(ref)
        else if (size === 2) local.push(ref)
        else boundary.push(ref)
      }
      items.push({ family: families, anchor, local, shared, singlePin, boundary, branches, excluded })
    }
  }
  return { anchors, families, skipped, items }
}
