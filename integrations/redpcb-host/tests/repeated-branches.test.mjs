import test from 'node:test'
import assert from 'node:assert/strict'
import { indexSnapshot } from '../capabilities/snapshot-index.js'
import { projectSnapshot } from '../capabilities/project-snapshot.js'

const request = { operation: 'repeats', maxMembers: 5 }
function board() {
  const links = {
    A: ['a', 'b', 'c', 'rail'], B: ['x', 'y', 'z', 'rail'],
    P: ['a', 'left'], Q: ['x', 'right'], D: ['b', 'c'], E: ['y', 'z'],
    F: ['b', 'supply'], G: ['y', 'supply'], T: ['a'], V: ['x'],
    socket: ['c', 'c', 'z', 'z'], other: ['left', 'right', 'extra'],
    reserve1: ['rail'], reserve2: ['rail'], reserve3: ['rail'], reserve4: ['rail'], isolated: [null],
  }
  const packages = { A: 'SO4', B: 'SO4', D: 'DZ', E: 'DZ', P: 'RES', Q: 'RES', F: 'FUSE', G: 'FUSE' }
  const pins = Object.entries(links).flatMap(([refdes, ns]) => ns.map(net => ({ refdes, net, token: 'private' })))
  return { components: Object.keys(links).map(name => ({ name, footprint: packages[name] ?? 'other', position: [1,2] })),
    shapes: [], pins, nets: [...new Set(pins.map(x => x.net).filter(Boolean))] }
}

test('discovers matching structures from the whole board and separates shared endpoints and probes', () => {
  const d = board()
  const found = indexSnapshot(d)(request)
  assert.equal(found.status, 'verified')
  assert.equal(found.total, 2)
  const [a,b] = found.items
  assert.deepEqual([a.anchor,b.anchor], ['A','B'])
  assert.equal(a.family, b.family)
  assert.deepEqual(a.local, ['D','F','P'])
  assert.deepEqual(b.local, ['E','G','Q'])
  assert.deepEqual(a.shared, ['socket'])
  assert.deepEqual(a.singlePin, ['T'])
  assert.deepEqual(a.excluded, [{ net: 'rail', memberCount: 6 }])
  assert.equal(a.branches.filter(n => n.peers.some(p => p.refdes === 'D')).length, 2)
  assert.doesNotMatch(JSON.stringify(found), /private|token|position/)
  d.pins.reverse(); d.components.reverse(); d.nets.reverse()
  assert.deepEqual(indexSnapshot(d)(request), found)
})

test('renumbering all objects, moving them and renaming nets does not drive membership', () => {
  const d = board()
  const names = new Map(d.components.map((c,i) => [c.name, `K${700-i}`]))
  for (const c of d.components) { c.name = names.get(c.name); c.position = [0,0] }
  d.nets = d.nets.map(n => 'new-' + n)
  for (const p of d.pins) { p.refdes = names.get(p.refdes); if (p.net) p.net = 'new-' + p.net }
  const result = indexSnapshot(d)(request)
  assert.equal(result.total, 2)
  assert.deepEqual(result.items.find(x => x.anchor === names.get('A')).local, ['D','F','P'].map(x => names.get(x)).sort())
})

test('rejects crossed bridges even when local counts and footprint histograms are unchanged', () => {
  for (const fault of ['cross', 'missing', 'merged', 'package']) {
    const d = board()
    const pin = (ref, net) => d.pins.find(x => x.refdes === ref && x.net === net)
    if (fault === 'cross') { pin('D','b').net = 'y'; pin('E','y').net = 'b' }
    if (fault === 'missing') pin('D','b').net = null
    if (fault === 'merged') pin('B','x').net = 'a'
    if (fault === 'package') d.components[0].footprint = 'other-package'
    assert.equal(indexSnapshot(d)(request).total, 0, fault)
  }
})

test('requires explicit fanout budget, no handpicked anchor, and excludes overbroad scopes', () => {
  const input = projectSnapshot().input
  const valid = { ...request, snapshotId: '26f9a217-75cc-48be-97a8-44acd6dbc9a8' }
  assert.ok(input.safeParse(valid).success)
  for (const patch of [{ refdes: 'A' }, { maxMembers: undefined }, { maxMembers: 33 }, { name: 'test' }]) {
    assert.equal(input.safeParse({ ...valid, ...patch }).success, false)
  }
  assert.equal(indexSnapshot(board())({ ...request, maxMembers: 2 }).total, 0)
})

test('multi-channel families page consistently and report indistinguishable branches rather than guessing', () => {
  const d = board()
  const copy = board()
  for (const c of copy.components) d.components.push({ ...c, name: `second-${c.name}` })
  for (const p of copy.pins) d.pins.push({ ...p, refdes: `second-${p.refdes}`, net: p.net && `second-${p.net}` })
  d.nets.push(...copy.nets.map(n => `second-${n}`))
  const query = indexSnapshot(d)
  const first = query(request)
  const last = query({ ...request, offset: first.nextOffset })
  assert.equal(first.total, 4)
  assert.equal(first.families, 1)
  assert.equal(first.nextOffset, 2)
  assert.equal(last.nextOffset, null)
  assert.deepEqual(last.items.map(item => item.anchor), ['second-A', 'second-B'])
  first.items[0].branches[0].peers[0].refdes = 'changed'
  assert.doesNotMatch(JSON.stringify(query(request)), /changed/)
  const symmetric = { ...d, components: ['A', 'B', 'T1', 'T2', 'T3', 'T4'].map(name => ({ name, footprint: 'x' })),
    nets: ['a','b','x','y','big'], pins: [] }
  for (const [refdes, nets] of Object.entries({ A: ['a','b','big'], B: ['x','y','big'], T1: ['a'], T2: ['b'], T3: ['x'], T4: ['y'] })) {
    for (const net of nets) symmetric.pins.push({ refdes, net })
  }
  assert.equal(indexSnapshot(symmetric)(request).skipped.ambiguous, 2)
})
