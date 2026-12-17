import assert from 'node:assert/strict'
import test from 'node:test'
import { indexSnapshot } from '../capabilities/snapshot-index.js'
import { projectSnapshot } from '../capabilities/project-snapshot.js'

function sample() {
  const rows = [
    ['U31', 'VRB_D-6W', ['24V_OUT', 'GND_OUT', 'GND_POWER', '+15V', '-15V', 'N888']],
    ['L7', 'SMD-16', ['ETH_TXP', 'ETH_TXN', 'N1', 'N2']],
    ['C9', 'C0603', ['GND_OUT', '24V_OUT']], ['C10', 'C0603', ['GND_OUT', '24V_OUT']],
    ['TP1', 'R0_3MM_PAD', ['GND_OUT']], ['TP2', 'PAD', ['GND_OUT', 'GND_POWER']],
    ['R5', 'C0603', ['N1', 'N2']], ['R6', 'R0603', ['SPI3_W5_MISO', 'SPI3_W5_MISO_']],
    ['J9', 'CON', ['ETH_TXP', 'ETH_TXN', 'GND_OUT', 'GND_OUT']], ['H1', 'HOLE320X600', [null]],
    ['X5', 'unknown', ['ETH_RXP', 'MYSTERY', 'OSCIN']], ['U2', 'SOT-223', ['GND_POWER', '+5V_D', '3.3VD', '3.3VD']],
  ]
  const pins = rows.flatMap(([refdes, , names]) => names.map(net => ({ refdes, net, token: 'secret' })))
  return { designName: 'example', units: 'mils', accuracy: 1, shapes: [], pins,
    components: rows.map(([name, footprint]) => ({ name, footprint, position: [9, 1] })),
    nets: [...new Set(pins.map(x => x.net).filter(Boolean)), 'unused', 'GND_SENSE', 'VDD_EN', 'CLK_EN'] }
}

test('component evidence distinguishes tentative roles, ambiguous capacitors and conflicting markings', () => {
  const q = indexSnapshot(sample())
  const get = refdes => q({ operation: 'componentRoles', refdes }).items[0]
  assert.equal(get('U31').role, 'power_conversion')
  assert.equal(get('U2').role, 'power_conversion')
  assert.equal(get('L7').role, 'multi_pin_magnetic')
  assert.equal(get('C9').role, 'capacitor')
  assert.equal(get('C9').context, 'rail_to_reference')
  assert.equal(get('C9').equivalentCount, 2)
  assert.equal(get('TP1').role, 'test_point')
  for (const r of ['TP2','R5']) assert.equal(get(r).assessment, 'conflict')
  assert.equal(get('X5').role, 'unknown')
  assert.equal(get('H1').role, 'mounting_hole')
  assert.equal(q({ operation: 'componentRoles', refdes: 'u31' }).status, 'not_found')
  assert.doesNotMatch(JSON.stringify(q({ operation: 'componentRoles' })), /secret|token|position|decoupling|MCU/)
})

test('net roles preserve exact identities, deduplicate member pins and require a complementary pair', () => {
  const q = indexSnapshot(sample())
  const get = name => q({ operation: 'netRoles', name }).items[0]
  assert.equal(get('GND_OUT').role, 'ground')
  assert.equal(get('GND_OUT').memberCount, 6)
  assert.equal(get('GND_OUT').pinCount, 7)
  assert.equal(get('ETH_TXP').mate, 'ETH_TXN')
  assert.equal(get('ETH_RXP').role, 'unknown')
  assert.equal(get('N888').role, 'unknown')
  for (const name of ['GND_SENSE','VDD_EN','CLK_EN']) assert.notEqual(get(name).role, 'power')
  for (const name of ['SPI3_W5_MISO', 'SPI3_W5_MISO_']) {
    assert.equal(get(name).name, name)
    assert.equal(get(name).role, 'bus_signal')
  }
  assert.equal(get('OSCIN').role, 'clock')
  assert.equal(get('unused').memberCount, 0)
  assert.equal(q({ operation: 'netRoles', name: 'absent' }).status, 'not_found')
})

test('role lists are paginated, detached, coordinate independent and accept only the correct selector', () => {
  const d = sample(), q = indexSnapshot(d)
  const page = q({ operation: 'netRoles' })
  assert.equal(page.nextOffset, 20)
  assert.equal(q({ operation: 'netRoles', offset: 20 }).items.length, d.nets.length - 20)
  d.components.reverse(); d.pins.reverse(); d.nets.reverse()
  for (const c of d.components) c.position = null
  const other = indexSnapshot(d)
  for (const operation of ['componentRoles', 'netRoles']) {
    const r = q({ operation })
    assert.deepEqual(r, other({ operation }))
    r.items[0].role = 'poisoned'
    assert.notEqual(q({ operation }).items[0].role, 'poisoned')
  }
  const schema = projectSnapshot().input
  const req = { operation: 'componentRoles', snapshotId: '26f9a217-75cc-48be-97a8-44acd6dbc9a8' }
  assert.ok(schema.safeParse(req).success)
  assert.ok(schema.safeParse({ ...req, refdes: 'U1' }).success)
  for (const patch of [{ name: 'VDD' }, { refdes: 'U1', offset: 1 }, { operation: 'netRoles', refdes: 'U1' }, { snapshotId: undefined }]) {
    assert.equal(schema.safeParse({ ...req, ...patch }).success, false)
  }
})

test('local clock evidence survives a series resistor but not an unrelated high-fanout rail', () => {
  const d = sample()
  const rows = [['U55','SMD',['GND_OUT','3.3VD','N8','N9']], ['R60','R0603',['N8','OSCIN']],
    ['R10','R0603',['N9','3.3VD']], ['R11','R0603',['GND_OUT','3.3VD']]]
  d.nets.push('N8','N9')
  for (const [name,footprint,names] of rows) {
    d.components.push({ name, footprint })
    for (const net of names) d.pins.push({ refdes: name, net })
  }
  const get = refdes => indexSnapshot(d)({ operation: 'componentRoles', refdes }).items[0]
  assert.equal(get('U55').role, 'clock_related')
  assert.deepEqual(get('U55').via, { net: 'N8', refdes: 'R60', clock: 'OSCIN' })
  assert.equal(get('R11').role, 'resistive_or_protection')
  d.pins.find(x => x.refdes === 'R60' && x.net === 'N8').net = '3.3VD'
  assert.equal(get('U55').role, 'ic_or_module')
})
