import assert from 'node:assert/strict'
import test from 'node:test'
import { baseline } from '../performance/baseline.js'

function sample(id, ms, options = {}) {
  return { report: { runId: id, status: 'reported', scenario: 'pcb-min-loop', temperature: 'hot',
    hostVersion: 'host', businessVersion: 'biz', models: ['model'], commit: 'revision', startSource: 'inbox',
    metrics: { netMs: ms, modelCount: 6, totalMs: ms + 1, waitMs: 1 }, ...options }, accepted: true }
}

test('three accepted runs establish a median; failed and incomplete attempts stay visible', () => {
  const [group] = baseline([sample('a', 30), sample('b', 100), sample('c', 50),
    { ...sample('d', 1), accepted: false }, sample('e', 1, { status: 'interrupted' }), sample('f', null)])
  assert.equal(group.attempts, 6)
  assert.equal(group.eligible, 3)
  assert.equal(group.netMs, 50)
  assert.equal(group.modelCount, 6)
  assert.equal(group.samples.length, 6)
})

test('separate startup, revision, model and measurement conditions; duplicates never increase evidence', () => {
  const rows = [sample('a', 10), sample('b', 20), sample('c', 30, { temperature: 'cold' }),
    sample('d', 1, { temperature: null }), sample('e', 5, { commit: 'other' }), sample('f', 9, { models: ['other'] }),
    sample('g', 2, { startSource: 'turn' })]
  const groups = baseline(rows)
  assert.equal(groups.length, 6)
  assert.ok(groups.every(g => g.netMs === null))
  assert.throws(() => baseline([...rows, rows[0]]), /duplicate/)
})

test('unreviewed or missing build identity remains insufficient even with four observations', () => {
  for (const options of [{ commit: null }, { temperature: 'starting' }, { models: [] }]) {
    const [group] = baseline([1, 2, 3, 4].map(n => sample(String(n), n, options)))
    assert.equal(group.eligible, 0)
  }
  const rows = [1, 2, 3, 4].map(n => sample(String(n), n))
  assert.equal(baseline(rows)[0].netMs, 2.5)
  assert.equal(baseline(rows.map(({ report }) => ({ report })))[0].eligible, 0)
})
