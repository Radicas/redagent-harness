import assert from 'node:assert/strict'
import test from 'node:test'
import { indexSnapshot } from '../capabilities/snapshot-index.js'
import { projectSnapshot } from '../capabilities/project-snapshot.js'

function sample(reverse = false) {
  const links = { U3: ['G', 'G', 'A', 'OUT1'], U4: ['G', 'B', 'OUT2'], R7: ['A', 'SIG'], R8: ['B', 'SIG_'],
    C31: ['A', 'G'], C32: ['B', 'G'], J: ['SIG', 'SIG_', 'OUT1', 'OUT2'], TP: ['A'], H1: [null], H2: [null] }
  const pins = Object.entries(links).flatMap(([refdes, names]) => names.map(net => ({ refdes, net, token: 'secret' })))
  return { designName: 'lab', units: 'mils', accuracy: 1, components: Object.keys(links).map(name => ({ name })),
    nets: [...new Set(pins.map(p => p.net).filter(Boolean)), 'unused'], shapes: [], pins: reverse ? pins.reverse() : pins }
}

test('branch evidence is stable, counts unique members and never silently drops the shared rail', () => {
  const q = indexSnapshot(sample())
  const req = { operation: 'branches', refdes: 'U3', maxMembers: 4 }
  const result = q(req)
  assert.equal(result.status, 'verified')
  assert.deepEqual(result, indexSnapshot(sample(true))(req))
  assert.equal(result.excludedNetCount, 0)
  assert.equal(result.total, 7)
  assert.equal(result.distinctPeers, 6)
  assert.deepEqual(result.items.find(x => x.net === 'G' && x.refdes === 'U4'),
    { net: 'G', refdes: 'U4', memberCount: 4, sourcePins: 2, targetPins: 1 })
  const local = q({ ...req, maxMembers: 3 })
  assert.equal(local.excludedNetCount, 2)
  assert.deepEqual(local.items.map(x => x.refdes), ['J'])
  assert.equal(q({ operation: 'branches', refdes: 'H1' }).total, 0)
  assert.doesNotMatch(JSON.stringify(result), /secret|token/u)
})

test('trace stops at four named nets and does not turn a multi-pin part into a wire', () => {
  const data = sample()
  const parts = ['J1', 'R1', 'C2', 'L3', 'R4', 'J2']
  data.components = parts.map(name => ({ name }))
  data.nets = ['a', 'b', 'c', 'd', 'e']
  data.pins = data.nets.flatMap((net, i) => parts.slice(i, i + 2).map(refdes => ({ refdes, net })))
  const q = indexSnapshot(data)
  const trace = { operation: 'trace', refdes: 'J1', target: 'R4' }
  assert.equal(q(trace).steps.length, 4)
  assert.equal(q({ ...trace, target: 'J2' }).status, 'no_path_in_scope')
  data.pins.push({ refdes: 'C2', net: null })
  assert.equal(indexSnapshot(data)(trace).status, 'no_path_in_scope')
})

test('a scoped trace follows a two-terminal link, does not bridge the connector or unnamed pins', () => {
  const query = indexSnapshot(sample())
  const req = { operation: 'trace', refdes: 'U3', target: 'J', name: 'A' }
  const path = query(req)
  assert.equal(path.status, 'verified')
  assert.deepEqual(path.steps.map(s => [s.from, s.net, s.to]), [['U3', 'A', 'R7'], ['R7', 'SIG', 'J']])
  assert.equal(query({ ...req, maxMembers: 3 }).status, 'no_path_in_scope')
  assert.equal(query({ ...req, name: 'B' }).status, 'net_not_on_source')
  assert.equal(query({ ...req, target: 'U4', name: 'OUT1' }).status, 'no_path_in_scope')
  assert.equal(query({ ...req, target: 'missing' }).status, 'not_found')
  assert.equal(query({ operation: 'trace', refdes: 'H1', target: 'H2' }).status, 'no_path_in_scope')
  assert.deepEqual(query(req), indexSnapshot(sample(true))(req))
})

test('only graph queries take the fanout filter, trace requires distinct endpoints and an existing snapshot', () => {
  const schema = projectSnapshot().input
  const req = { operation: 'trace', snapshotId: '26f9a217-75cc-48be-97a8-44acd6dbc9a8', refdes: 'U3', target: 'J' }
  assert.ok(schema.safeParse(req).success)
  for (const patch of [{ target: undefined }, { target: 'U3' }, { snapshotId: undefined }, { offset: 1 },
    { maxMembers: 1 }, { maxMembers: 3.2 }, { operation: 'component', target: undefined, maxMembers: 5 }]) {
    assert.equal(schema.safeParse({ ...req, ...patch }).success, false)
  }
})
