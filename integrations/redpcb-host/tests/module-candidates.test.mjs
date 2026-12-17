import assert from 'node:assert/strict'
import test from 'node:test'
import { indexSnapshot } from '../capabilities/snapshot-index.js'
import { projectSnapshot } from '../capabilities/project-snapshot.js'

function board() {
  const parts = [
    ['U91','VRB_A',['24V_IN','GND_IN','+5V_D','GND_POWER','N1']],
    ['U92','SOT-223',['+5V_D','3.3VD','3.3VD','GND_POWER']],
    ['U93','SOP',['N2','GND_POWER','OUT_LED1']], ['J5','CON',['N3','3.3VD','GND_POWER']],
    ['R21','R0603',['N1','GND_IN']], ['C80','C0603',['+5V_D','GND_POWER']],
    ['C81','C0603',['GND_POWER','+5V_D']], ['R35','R0603',['N1','N2']],
    ['R33','R0603',['N2','N3']], ['TP9','PAD',['N1']], ['H7','HOLE',[null]],
    ['R34','C0603',['N1','GND_IN']], ['C82','C0603',['3.3VD','GND_IN']],
  ]
  const pins = parts.flatMap(([refdes,,ns]) => ns.map(net => ({ refdes, net, token: 'secret' })))
  return { components: parts.map(([name,footprint]) => ({ name, footprint, position: [1,2] })),
    pins, nets: [...new Set(pins.map(p => p.net).filter(Boolean))], shapes: [], units: 'mils', accuracy: 1 }
}

test('whole-board ranking retains rail-only converters and separates local, shared, test and undecided parts', () => {
  const q = indexSnapshot(board())
  const anchors = q({ operation: 'anchors' })
  assert.equal(anchors.status, 'verified')
  assert.deepEqual(anchors.items.map(x => x.refdes).sort(), ['J5','U91','U92','U93'])
  const rail = anchors.items.find(x => x.refdes === 'U92')
  assert.equal(rail.role, 'power_conversion')
  assert.equal(rail.localNets, 0)
  assert.equal(rail.priority, 'primary')
  const part = refdes => q({ operation: 'module', refdes })
  const a = part('U91')
  const member = id => a.items.find(x => x.refdes === id)
  assert.equal(member('R21').relation, 'local_candidate')
  assert.equal(member('TP9').relation, 'test_point')
  assert.equal(member('R34').relation, 'unresolved')
  assert.equal(member('R35').relation, 'shared')
  assert.deepEqual(member('R35').otherAnchors, ['U93'])
  assert.deepEqual(member('R35').links, [{ anchor: 'U93', net: 'N2' }])
  for (const id of ['C80','C81']) {
    assert.equal(member(id).relation, 'rail_ambiguous')
    assert.deepEqual(member(id).evidence.map(e => e.net), ['+5V_D','GND_POWER'])
    assert.equal(part('U92').items.find(x => x.refdes === id).relation, 'rail_ambiguous')
  }
  assert.equal(member('C82'), undefined)
  assert.equal(member('U92'), undefined)
  assert.equal(part('C80').status, 'not_anchor')
  assert.equal(part('missing').status, 'not_found')
  assert.equal(part('U93').items.find(x => x.refdes === 'R33').relation, 'shared')
  assert.doesNotMatch(JSON.stringify(a), /secret|position|token/u)
})

test('a unique controller retains separate clock, bus, differential and supply evidence', () => {
  const d = board()
  const rows = [ ['U10', 'WIZNET_W5500', ['OSCIN','SPI_MISO','ETH_RXP','ETH_RXN','+5V_D','GND_POWER',null]],
    ['R50','R0603',['OSCIN','N50']], ['R60','R0603',['SPI_MISO','N60']],
    ['R70','R0603',['ETH_RXP','N70']], ['R80','R0603',['ETH_RXN','N70']], ['J2','CON',['ETH_RXP','ETH_RXN','GND_IN']] ]
  for (const [name,footprint,names] of rows) {
    d.components.push({ name, footprint })
    for (const net of names) d.pins.push({ refdes: name, net })
  }
  d.nets = [...new Set(d.pins.map(p => p.net).filter(Boolean))]
  const q = indexSnapshot(d)
  const group = q({ operation: 'module', refdes: 'U10' })
  assert.equal(group.anchor.role, 'ethernet_controller')
  assert.deepEqual(group.sections, { clock: 1, bus_signal: 1, differential_candidate: 3, supply: 2 })
  assert.deepEqual(group.items.find(x => x.refdes === 'R70').sections, ['differential_candidate'])
  assert.equal(q({ operation: 'module', refdes: 'J2' }).items.find(x => x.refdes === 'U10').relation, 'boundary')
})

test('enumeration and location do not affect modules; conflicting parts and broad anonymous nets do not dominate', () => {
  const d = board()
  for (let i = 0; i < 50; i++) {
    d.components.push({ name: `TP${100+i}`, footprint: 'PAD' })
    d.pins.push({ refdes: `TP${100+i}`, net: 'N1' })
  }
  const req = { operation: 'module', refdes: 'U91' }
  const a = indexSnapshot(d)(req)
  assert.equal(a.anchor.broadNets, 1)
  assert.ok(!a.items.some(x => x.refdes === 'R21'))
  d.components.reverse(); d.pins.reverse(); d.nets.reverse()
  for (const c of d.components) c.position = null
  assert.deepEqual(indexSnapshot(d)(req), a)
})

test('module pages do not truncate high fanout domains or allow clients to override the anchor list', () => {
  const d = board()
  for (let i = 0; i < 40; i++) {
    d.components.push({ name: `C${200+i}`, footprint: 'C0603' })
    for (const net of ['+5V_D','GND_POWER']) d.pins.push({ refdes: `C${200+i}`, net })
  }
  const q = indexSnapshot(d), request = { operation: 'module', refdes: 'U92' }
  const a = q(request)
  assert.equal(a.total, 42)
  assert.equal(a.items.length, 20)
  assert.equal(a.nextOffset, 20)
  assert.equal(q({ ...request, offset: 40 }).items.length, 2)
  a.items[0].evidence[0].net = 'changed'
  assert.doesNotMatch(JSON.stringify(q(request)), /changed/u)
  const schema = projectSnapshot().input
  const req = { ...request, snapshotId: '26f9a217-75cc-48be-97a8-44acd6dbc9a8' }
  assert.ok(schema.safeParse(req).success)
  for (const patch of [{ operation: 'anchors' }, { refdes: undefined }, { target: 'J5' }, { maxMembers: 5 }]) {
    assert.equal(schema.safeParse({ ...req, ...patch }).success, false)
  }
})
