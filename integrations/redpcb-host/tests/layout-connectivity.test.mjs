import assert from 'node:assert/strict'
import test from 'node:test'
import { connectivity, readConnectivity } from '../smoke/layout-connectivity.mjs'

const pin = (token, net) => ({ type: 'pin', token, net, bbox: [[1, 2], [3, 4]] })
const data = () => ({ components: [{ name: 'U1' }, { name: 'C1' }], final: [{ name: 'C1' }, { name: 'U1' }],
  pins: [pin('p1', 'P'), pin('p2', 'P'), pin('p3', null), pin('p4', 'P')],
  groups: { U1: [pin('p1', 'P')], C1: [pin('p2', 'P'), pin('p3', null), pin('p4', 'P')] } })

test('shared nets count adjacent components once, without exposing editable handles', () => {
  const report = connectivity(data(), 'U1')
  assert.equal(report.pinCount, 4)
  assert.equal(report.noNetName, 1)
  assert.equal(report.neighborCount, 1)
  assert.deepEqual(report.shared, [{ net: 'P', others: ['C1'] }])
  assert.ok(!JSON.stringify(report).includes('p1'))
})

test('rejects missing, duplicate, changed or stale pin ownership evidence', () => {
  for (const change of [d => d.pins.pop(), d => d.groups.C1.pop(), d => d.groups.C1.push(d.groups.U1[0]),
    d => { d.pins[0].net = 'changed' }, d => { d.final[0].rotation = 90 }, d => { delete d.groups.C1 }]) {
    const d = data()
    change(d)
    assert.throws(() => connectivity(d, 'U1'))
  }
})

test('research query follows physical cursors and rejects a repeated cursor or incomplete children', async () => {
  const d = data()
  let mode = 'normal'
  async function call(name, args) {
    if (name === 'design_findbyname_query_v1') return { total: 2, offset: 0, has_more: false,
      objects: d.components.map(c => ({ ...c, type: 'component', token: c.name, match_count: 1 })) }
    const base = { units: 'mils', accuracy: 1, unsupported_types: [], next_cursor: null }
    if (name === 'ecad_objects_list_v1') {
      if (args.cursor === null || mode === 'repeat') return { ...base, total: 4, objects: d.pins.slice(0, 1), next_cursor: 'next' }
      assert.equal(args.cursor, 'next')
      return { ...base, total: 4, objects: d.pins.slice(1) }
    }
    assert.equal(name, 'ecad_objects_children_v1')
    const objects = d.groups[args.token]
    return { ...base, objects, total: objects.length + Number(mode === 'partial') }
  }
  assert.deepEqual(await readConnectivity(call, 'U1'), connectivity(d, 'U1'))
  mode = 'repeat'
  await assert.rejects(readConnectivity(call, 'U1'), /repeated cursor/)
  mode = 'partial'
  await assert.rejects(readConnectivity(call, 'U1'))
})
