/** Deterministic placement review, using only connectivity and schematic evidence. */
import { repeatedBranches } from './repeated-branches.js'

const recommendations = {
  anchor: '先复核核心器件的固定位置、引脚和结构约束。',
  strong: '优先复核紧凑摆放，按实际焊盘和回流路径确认。',
  weak: '保留功能关联，单独评估距离与方向。',
  shared: '联合检查各服务对象和回流路径，不独占分配。',
  unresolved: '暂不分配，先核对缺失证据或独立约束。',
}

/**
 * @param graph - Validated PCB incidences. Physical placement is not an input to the decisions.
 * @param roles - Component and net candidates.
 * @param modules - Snapshot-local module query.
 * @param schematic - Optional capture-scoped drawing evidence.
 * @returns One row per board reference. Repetition is independent of membership strength.
 */
export function layoutGroups(graph, roles, modules, schematic) {
  const all = (items, extra) => ({ items, ...extra })
  const { items: roots, localLimit } = modules({ operation: 'anchors' }, all)
  const profiles = new Map()
  for (const refdes of roles.parts.keys()) {
    profiles.set(refdes, schematic?.query({ operation: 'component', refdes }))
  }
  const conflicted = ref => profiles.get(ref)?.status === 'conflict' || roles.parts.get(ref).assessment === 'conflict'
  const anchors = new Set(roots.map(row => row.refdes).filter(ref => !conflicted(ref)))
  const links = new Map()
  for (const refdes of [...anchors].sort()) {
    for (const row of modules({ operation: 'module', refdes }, all).items) {
      if (!links.has(row.refdes)) links.set(row.refdes, [])
      links.get(row.refdes).push({ anchor: refdes, relation: row.relation, nets: row.evidence.map(e => e.net) })
    }
  }
  const families = new Map()
  for (const { anchor, family } of repeatedBranches(graph, localLimit).items) {
    if (!anchors.has(anchor)) continue
    if (!families.has(family)) families.set(family, [])
    families.get(family).push(anchor)
  }
  const familyByRef = new Map()
  for (const [family, refs] of families) {
    if (refs.length > 1) for (const ref of refs) familyByRef.set(ref, family)
  }
  const distribution = { anchor: 0, strong: 0, weak: 0, shared: 0, unresolved: 0 }
  const items = []
  for (const refdes of [...roles.parts.keys()].sort()) {
    const part = roles.parts.get(refdes), profile = profiles.get(refdes)
    const candidates = links.get(refdes) ?? []
    const refs = candidates.map(c => c.anchor)
    const near = profile?.status === 'aligned' ? profile.nearby.filter(p => refs.includes(p.ref)
      && roles.parts.get(p.ref).role !== 'connector' && profiles.get(p.ref)?.status === 'aligned') : []
    const hint = near.length === 1 ? near[0].ref : null
    const [first] = candidates
    let relation = 'unresolved', reason = 'no_local_anchor', confidence = 'low'
    if (conflicted(refdes)) reason = 'conflicting_evidence'
    else if (anchors.has(refdes)) {
      relation = 'anchor'; reason = part.reason; confidence = 'medium'
    } else if (['test_point', 'mounting_hole', 'connector'].includes(part.role)) reason = 'independent_constraint'
    else if (part.assessment !== 'candidate' || part.unnamedPins) reason = 'incomplete_identity'
    else if (first && candidates.some(c => c.relation === 'rail_ambiguous')) {
      relation = 'shared'; reason = 'supply_pair_only'
    } else if (candidates.length > 1 || first?.relation === 'shared') {
      relation = 'shared'; reason = 'multiple_anchors'; confidence = 'medium'
    } else if (first?.relation === 'local_candidate') {
      const compact = hint && ['resistor', 'capacitor'].includes(part.role) && roles.parts.get(hint).role !== 'connector'
      relation = compact ? 'strong' : 'weak'
      reason = compact ? 'local_net_and_schematic_neighbor' : 'local_net_only'
      confidence = compact ? 'high' : 'medium'
    }
    const rc = []
    if (relation === 'shared' && hint && part.role === 'resistor') {
      for (const net of candidates.find(c => c.anchor === hint).nets) {
        const info = roles.nets.get(net)
        if (info.memberCount > localLimit || ['power', 'ground'].includes(info.role)) continue
        for (const { refdes: peer } of graph.members.get(net)) {
          if (roles.parts.get(peer).role === 'capacitor' && profiles.get(peer)?.status === 'aligned'
            && profile.nearby.some(p => p.ref === peer)) rc.push({ peer, net })
        }
      }
    }
    distribution[relation]++
    items.push({ refdes, role: part.role, relation, reason, confidence, recommendation: recommendations[relation],
      ...(rc.length === 1 ? { localRC: rc[0] } : {}),
      family: familyByRef.get(refdes) ?? null, anchors: refs.slice(0, 8), anchorCount: refs.length,
      evidence: candidates.slice(0, 8), hint: relation === 'shared' || relation === 'strong' || relation === 'weak' ? hint : null,
      issues: profile?.issues ?? [] })
  }
  return { items, distribution, families: new Set(familyByRef.values()).size, scope: 'placement_candidates_only', executable: false }
}
