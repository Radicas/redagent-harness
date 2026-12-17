import assert from 'node:assert/strict'
import test from 'node:test'
import { indexSnapshot } from '../capabilities/snapshot-index.js'

const box = [[0, 0], [1, 1]]
const component = name => ({ name, position: [0, 0], rotation: 0, side: 'top', footprint: '0603',
  locatable: true, bbox: structuredClone(box), token: 'private' })
const pin = (refdes, net) => ({ refdes, net, bbox: box, locked: true, editable_token: 'private' })
const fixture = () => ({ designName: 'demo', units: 'mils', accuracy: 1, placementBounds: null,
  components: [component('U1'), component('C1'), { ...component('R1'), locatable: false, position: null, bbox: null }],
  nets: ['GND', '+5V', 'unused'],
  pins: [pin('U1', 'GND'), pin('U1', 'GND'), pin('U1', '+5V'), pin('U1', null),
    pin('C1', 'GND'), pin('C1', '+5V'), pin('R1', null)],
  shapes: [{ subclass: 'ROUTE KEEPOUT/TOP', net: null, bbox: [[2, 2], [4, 4]], locked: false, token: 'private' }],
})

test('component and summary views preserve unknowns, omit handles and isolate snapshot data', () => {
  const d = fixture()
  const query = indexSnapshot(d)
  d.components[0].bbox[0][0] = -1
  const summary = query({ operation: 'summary' })
  assert.deepEqual([summary.components, summary.nets, summary.pins, summary.shapes, summary.noNetName], [3, 3, 7, 1, 2])
  assert.equal(summary.placementBounds, null)
  const detail = query({ operation: 'component', refdes: 'U1' })
  assert.equal(detail.status, 'verified')
  assert.equal(detail.units, 'mils')
  assert.equal(detail.accuracy, 1)
  assert.deepEqual(detail.component.bbox, box)
  assert.equal(detail.items.length, 4)
  assert.equal(detail.items[3].net, null)
  assert.doesNotMatch(JSON.stringify(detail), /private|token|editable/)
  detail.items[0].bbox[0][0] = 42
  assert.deepEqual(query({ operation: 'component', refdes: 'U1' }).items[0].bbox, [[0, 0], [1, 1]])
  assert.equal(query({ operation: 'component', refdes: 'R1' }).component.position, null)
})

test('nets count distinct members and neighbors count shared named nets, not pins or functional links', () => {
  const q = indexSnapshot(fixture())
  assert.deepEqual(q({ operation: 'net', name: 'GND' }).items, [{ refdes: 'U1', pinCount: 2 }, { refdes: 'C1', pinCount: 1 }])
  assert.equal(q({ operation: 'net', name: 'unused' }).total, 0)
  assert.equal(q({ operation: 'net', name: 'gnd' }).status, 'not_found')
  const neighbors = q({ operation: 'neighbors', refdes: 'U1' })
  assert.equal(neighbors.scope, 'shared_nets_only')
  assert.deepEqual(neighbors.items, [{ refdes: 'C1', sharedNetCount: 2 }])
  assert.equal(q({ operation: 'neighbors', refdes: 'R1' }).total, 0)
  assert.equal(q({ operation: 'neighbors', refdes: 'U2' }).status, 'not_found')
})

test('region screens closed boxes, reports unchecked geometry and does not imply collision', () => {
  const q = indexSnapshot(fixture())
  const region = q({ operation: 'region', box: [[1, 1], [2, 2]] })
  assert.equal(region.scope, 'aabb_intersection_only')
  assert.equal(region.unchecked, 1)
  assert.equal(region.total, 10)
  assert.deepEqual([...new Set(region.items.map(x => x.kind))], ['component', 'pin', 'shape'])
  assert.doesNotMatch(JSON.stringify(region), /private|token|editable/)
  assert.equal(q({ operation: 'region', box: [[5, 6], [7, 8]] }).total, 0)
  for (const invalid of [null, [[1, 2], [0, 3]], [[0, 0], [Infinity, 2]]]) {
    assert.equal(q({ operation: 'region', box: invalid }).status, 'invalid_input')
  }
})

test('high fanout and large packages page every list at 20 without quadratic neighbor materialization', () => {
  const components = Array.from({ length: 2000 }, (_, i) => component(`U${i}`))
  const nets = Array.from({ length: 21 }, (_, i) => `N${i}`)
  const pins = [...components.map(c => pin(c.name, 'N0')), ...nets.slice(1).map(n => pin('U0', n))]
  const q = indexSnapshot({ ...fixture(), components, pins, nets })
  for (const input of [{ operation: 'components' }, { operation: 'nets' }, { operation: 'net', name: 'N0' },
    { operation: 'component', refdes: 'U0' }, { operation: 'neighbors', refdes: 'U0' }, { operation: 'region', box }]) {
    const first = q(input)
    assert.equal(first.items.length, 20)
    assert.equal(first.nextOffset, 20)
    assert.equal(first.offset, 0)
    const last = q({ ...input, offset: first.total - 1 })
    assert.equal(last.items.length, 1)
    assert.equal(last.nextOffset, null)
  }
  assert.equal(q({ operation: 'neighbors', refdes: 'U0' }).total, 1999)
  for (const offset of [-1, 1.2, '0']) assert.equal(q({ operation: 'components', offset }).status, 'invalid_input')
  assert.equal(q({ operation: 'move' }).status, 'invalid_input')
})
