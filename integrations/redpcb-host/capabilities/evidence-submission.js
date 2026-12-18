/**
 * Check a model submission while keeping malformed claims visible as unverified.
 * @param method - The project snapshot method.
 * @param snapshotId - Identifier of the captured snapshot.
 * @param claims - Model-submitted connection claims.
 * @param read - Editor read callback used by the snapshot method.
 * @param context - Snapshot session and assignment.
 * @returns The checked report, or the snapshot's blocked result.
 */
export async function submitEvidence(method, snapshotId, claims, read, context) {
  if (!Array.isArray(claims) || claims.length > 32) return { status: 'blocked', reason: 'invalid_input' }
  const valid = []
  const positions = claims.map(claim => {
    const parsed = method.input.safeParse({ operation: 'reportEvidence', snapshotId, reportClaims: [claim] })
    if (!parsed.success) return false
    valid.push(parsed.data.reportClaims[0])
    return true
  })
  const report = await method.query({ operation: 'reportEvidence', snapshotId, reportClaims: valid }, read, context)
  if (report.status !== 'reviewed') return report
  if (report.items.length !== valid.length) return { status: 'blocked', reason: 'incomplete_check' }
  let offset = 0
  return { ...report, items: claims.map((claim, index) => positions[index]
    ? { ...report.items[offset++], index }
    : { index, claim, assessment: 'unverified', reason: 'invalid_input' }) }
}
