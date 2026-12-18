/**
 * Build a report from independently checked connection claims.
 * @param claims - Connections submitted for the same snapshot.
 * @param check - The snapshot's module-incidence query.
 * @returns Per-claim results without model-authored verdicts or electrical interpretations.
 */
export function evidenceReport(claims, check) {
  const items = claims.map(({ refdes, ...claim }, index) => {
    const result = check({ operation: 'checkEvidence', refdes, claims: [claim] })
    if (result.status === 'not_anchor' || result.status === 'not_found') {
      return { index, refdes, ...claim, assessment: 'unverified', reason: result.status }
    }
    const item = result.items?.[0]
    if (item?.supported === true) {
      return { index, refdes, ...claim, assessment: 'supported', relation: item.relation, netRole: item.netRole }
    }
    if (item?.supported === false) {
      return { index, refdes, ...claim, assessment: item.reason === 'not_in_module' ? 'unverified' : 'rejected', reason: item.reason }
    }
    return { index, refdes, ...claim, assessment: 'unverified', reason: 'check_unavailable' }
  })
  return { status: 'reviewed', scope: 'module_incidence_only', functionVerified: false, items }
}
