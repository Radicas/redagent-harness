import assert from 'node:assert/strict'
import test from 'node:test'
import { indexSnapshot } from '../capabilities/snapshot-index.js'
import { projectSnapshot } from '../capabilities/project-snapshot.js'

const snapshotId = '26f9a217-75cc-48be-97a8-44acd6dbc9a8'
const request = { operation: 'brief', refdes: 'U9' }
const check = { operation: 'checkEvidence', refdes: 'U9', claims: [{ peer: 'R7', net: 'A', viaNet: 'A_', other: 'J2' }] }
function fixture() {
  const parts = [ ['U9', 'SOP', ['A','GND','VDD']], ['J2','CON',['A_','GND','VDD']],
    ['R7','R0603',['A','A_']], ['C1','C0603',['GND','VDD']], ['TP1','PAD',['A']],
    ['U8','SOP',['GND','VDD','RESET']], ['C2','C0603',['B','GND']], ['R8','R0603',['B','RESET']] ]
  const pins = parts.flatMap(([refdes,,names]) => names.map(net => ({ refdes, net, token: 'secret' })))
  return { designName: 'board', units: 'mils', accuracy: 1, nets: [...new Set(pins.map(p => p.net))],
    components: parts.map(([name,footprint]) => ({ name, footprint, position:[1,2] })), pins, shapes: [] }
}

test('brief leads with a local connection, preserves uncertainty and advertises bounded follow-ups', () => {
  const d = fixture()
  const q = indexSnapshot(d)
  const brief = q(request)
  assert.equal(brief.status, 'verified')
  assert.equal(brief.total, 3)
  assert.equal(brief.anchor.footprint, 'SOP')
  assert.equal(brief.distribution.rail_ambiguous, 1)
  assert.deepEqual(brief.items.find(i => i.peer === 'R7').links, [['A_', 'J2']])
  assert.doesNotMatch(JSON.stringify(brief), /secret|token|position|R8/)
  assert.equal(q({ ...request, refdes: 'C1' }).status, 'not_anchor')
  assert.equal(q({ ...request, refdes: 'U404' }).status, 'not_found')
  d.pins.reverse();d.components.reverse()
  assert.deepEqual(indexSnapshot(d)(request),brief)
})

test('only exact, anchored direct and two-leg evidence passes; no inference of electrical function', () => {
  const q = indexSnapshot(fixture())
  const result = q(check)
  assert.equal(result.status, 'verified')
  assert.equal(result.functionVerified, false)
  assert.equal(result.items[0].relation, 'shared')
  assert.equal(q({ ...check, claims: [{peer:'C1', net:'VDD'}] }).items[0].relation, 'rail_ambiguous')
  for (const patch of [{ peer:'R99' }, { net:'A_' }, { net:'missing' }, { viaNet:'A' }, { other:'U8' }, { peer:'R8', net:'B' }]) {
    const bad = q({ ...check, claims: [...check.claims, { ...check.claims[0], ...patch }] })
    assert.equal(bad.status, 'rejected')
    assert.equal(bad.items[0].supported, true)
    assert.equal(bad.items[1].supported, false)
  }
})

test('model inputs reject unsupported fields, one-sided links, empty checks and excess claims', () => {
  const schema = projectSnapshot().input
  for (const r of [request, check]) assert.ok(schema.safeParse({ ...r, snapshotId }).success)
  for (const row of [{ ...request, claims: check.claims }, { ...check, claims: [] }, { ...check, claims: Array(9).fill(check.claims[0]) },
    { ...check, claims: [{ peer: 'R7', net: 'A', other: 'J2' }] }, { ...check, claims: [{ peer:'R7', net:'A', role:'confirmed' }] },
    { ...check, offset: 1 }, { ...request, refdes: undefined }, { ...check, operation: 'module' }]) {
    assert.equal(schema.safeParse({ ...row, snapshotId }).success, false)
  }
})

test('connection reports check each item and preserve scope limits', () => {
  const q = indexSnapshot(fixture())
  const reportClaims = [
    { refdes: 'U9', peer: 'R7', net: 'A', viaNet: 'A_', other: 'J2' },
    { refdes: 'U9', peer: 'R7', net: 'A_' },
    { refdes: 'U9', peer: 'R8', net: 'B' },
    { refdes: 'C1', peer: 'U9', net: 'VDD' },
    { refdes: 'U404', peer: 'R7', net: 'A' },
  ]
  const result = q({ operation: 'reportEvidence', reportClaims })
  assert.equal(result.functionVerified, false)
  assert.equal(result.scope, 'module_incidence_only')
  assert.deepEqual(result.items.map(i => [i.assessment, i.reason]), [
    ['supported', undefined], ['rejected', 'direct_net_mismatch'], ['unverified', 'not_in_module'],
    ['unverified', 'not_anchor'], ['unverified', 'not_found'],
  ])
  assert.deepEqual(q({ operation: 'reportEvidence', reportClaims: [] }).items, [])
  const schema = projectSnapshot().input
  const request = { operation: 'reportEvidence', snapshotId, reportClaims }
  assert.equal(schema.safeParse(request).success, true)
  for (const patch of [
    { reportClaims: [{ ...reportClaims[0], assessment: 'supported' }] },
    { reportClaims: [{ refdes: 'U9', peer: 'R7', net: 'A', other: 'J2' }] },
    { reportClaims: Array(33).fill(reportClaims[0]) }, { refdes: 'U9' }, { offset: 0 },
  ]) assert.equal(schema.safeParse({ ...request, ...patch }).success, false)
})

test('brief pages cover every peer once and preserve the exact names of ambiguous nets', () => {
  const d = fixture()
  for (let i = 0; i < 17; i++) {
    const refdes = `C${i+10}`
    d.components.push({ name: refdes, footprint: 'C0603' })
    d.pins.push({ refdes, net: 'VDD' }, { refdes, net: 'GND' })
  }
  const q = indexSnapshot(d)
  const peers = []
  let offset = 0
  do {
    const page = q({ ...request, offset })
    assert.ok(page.items.length <= 8)
    peers.push(...page.items.map(x => x.peer))
    offset = page.nextOffset
  } while (offset !== null)
  assert.equal(peers.length, 20)
  assert.equal(new Set(peers).size, 20)
  assert.equal(q({ ...check, claims: [{ peer: 'C10', net: 'vdd' }] }).status, 'rejected')
})
