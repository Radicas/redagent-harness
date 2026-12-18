import assert from 'node:assert/strict'
import { test } from 'node:test'
import { submitEvidence } from '../capabilities/evidence-submission.js'
import { projectSnapshot } from '../capabilities/project-snapshot.js'

const snapshotId = '26f9a217-75cc-48be-97a8-44acd6dbc9a8'
const input = projectSnapshot().input

test('a malformed model claim stays unverified while other claims retain their own result', async () => {
  const claims = [
    { refdes: 'U6', peer: 'R29', net: 'OSCIN' },
    { refdes: 'U6', peer: 'R15', net: 'MISO', other: 'MISO_' },
    { refdes: 'U6', peer: 'R31', net: 'ETH_TXP' },
  ]
  const method = { input, async query(request) {
    assert.deepEqual(request.reportClaims, [claims[0], claims[2]])
    return { status: 'reviewed', scope: 'module_incidence_only', functionVerified: false, items: [
      { ...claims[0], index: 0, assessment: 'supported' },
      { ...claims[2], index: 1, assessment: 'rejected', reason: 'direct_net_mismatch' },
    ] }
  } }
  const report = await submitEvidence(method, snapshotId, claims, undefined, undefined)
  assert.deepEqual(report.items.map(item => [item.index, item.assessment, item.reason]), [
    [0, 'supported', undefined], [1, 'unverified', 'invalid_input'], [2, 'rejected', 'direct_net_mismatch'],
  ])
  assert.deepEqual(report.items[1].claim, claims[1])
})

test('an unavailable snapshot or an incomplete check cannot produce a report', async () => {
  const claim = { refdes: 'U6', peer: 'R29', net: 'OSCIN' }
  for (const response of [{ status: 'blocked', reason: 'snapshot_unavailable' }, { status: 'reviewed', items: [] }]) {
    const report = await submitEvidence({ input, query: async () => response }, snapshotId, [claim], undefined, undefined)
    assert.equal(report.status, 'blocked')
  }
  assert.equal((await submitEvidence({ input }, snapshotId, Array(33).fill(claim))).reason, 'invalid_input')
})
