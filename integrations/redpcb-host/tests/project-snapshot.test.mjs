import test from 'node:test'
import assert from 'node:assert/strict'
import { projectSnapshot } from '../capabilities/project-snapshot.js'

const designPath = 'C:/fixtures/sample.rpcb'
const capture = async function* (read) {
  await read('settings')
  yield
  await read('settings')
  return { designName: 'sample', units: 'mils', accuracy: 1, placementBounds: null,
    components: [], nets: [], pins: [], shapes: [] }
}

test('cached queries stay within the session, assignment and capture ID and never rescan', async () => {
  const method = projectSnapshot(capture, 1)
  const ctx = { session: {}, assignment: 'a', designPath, live: () => true }
  const first = await method.query({ operation: 'capture' }, async () => ({}), ctx)
  assert.equal(first.status, 'capturing')
  const { snapshotId } = first
  const summary = { operation: 'summary', snapshotId }
  const noRead = () => assert.fail('cache should not scan the editor')
  assert.notEqual((await method.query(summary, noRead, ctx)).status, 'verified')
  const result = await method.query({ operation: 'continue', snapshotId }, async () => ({}), ctx)
  assert.equal(result.status, 'verified')
  assert.equal((await method.query(summary, noRead, ctx)).snapshotId, snapshotId)
  for (const change of [{ session: {} }, { assignment: 'b' }, { designPath: 'other' }]) {
    assert.notEqual((await method.query(summary, noRead, { ...ctx, ...change })).status, 'verified')
  }
  await method.query({ operation: 'capture' }, async () => ({}), ctx)
  assert.notEqual((await method.query(summary, noRead, ctx)).status, 'verified')
})

test('failed continuation discards partial results and rejects raw control inputs', async () => {
  const method = projectSnapshot(capture, 1)
  for (const input of [{ operation: 'capture', token: 'private' }, { operation: 'summary' }, { operation: 'net', snapshotId: 'invalid' }]) {
    assert.equal(method.input.safeParse(input).success, false)
  }
  const ctx = { session: {}, assignment: 'a', designPath, live: () => true }
  const { snapshotId } = await method.query({ operation: 'capture' }, async () => ({}), ctx)
  const next = { operation: 'continue', snapshotId }
  await assert.rejects(method.query(next, async () => { throw Error('binding changed') }, ctx))
  assert.equal((await method.query(next, async () => ({}), ctx)).reason, 'snapshot_unavailable')
})

test('a rejected capture reports its evidence failure, without publishing or logging board data', async () => {
  const method = projectSnapshot()
  const ctx = { session: {}, assignment: 'a', designPath, live: () => true }
  const result = await method.query({ operation: 'capture' }, async () => ({ design: { open: true, name: 'other' } }), ctx)
  assert.deepEqual(result, { status: 'failed', reason: 'open_design_mismatch' })
})

test('explicit validation detects external changes and revokes stale snapshots', async () => {
  let x = 0
  const method = projectSnapshot(async function* () {
    yield 'design'
    return { designName: 'sample', units: 'mils', accuracy: 1, placementBounds: [[0, 0], [x + 1, 1]],
      components: [], nets: [], pins: [], shapes: [] }
  })
  const ctx = { session: {}, assignment: 'a', designPath, live: () => true }
  const { snapshotId } = await method.query({ operation: 'capture' }, null, ctx)
  const run = operation => method.query({ operation, snapshotId }, null, ctx)
  assert.equal((await run('validate')).comparison, 'unchanged')
  x++
  assert.equal((await run('validate')).reason, 'snapshot_changed')
  assert.equal((await run('summary')).reason, 'snapshot_unavailable')
})
