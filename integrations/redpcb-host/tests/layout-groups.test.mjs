import test from 'node:test'
import assert from 'node:assert/strict'
import { indexSnapshot } from '../capabilities/snapshot-index.js'
import { projectSnapshot } from '../capabilities/project-snapshot.js'

const parts = [
  ['U1', 'SOP', ['VCC', 'GND', 'A', 'B']], ['U2', 'SOP', ['VCC', 'GND', 'C', 'D']],
  ['R1', 'R0603', ['A', 'GND']], ['R2', 'R0603', ['C', 'GND']],
  ['C1', 'C0603', ['A', 'GND']], ['C2', 'C0603', ['C', 'GND']],
  ['D1', 'SMA', ['B', 'GND']], ['D2', 'SMA', ['D', 'GND']],
  ['C3', 'C0603', ['VCC', 'GND']], ['H1', 'HOLE', ['GND']], ['TP1', 'PAD', ['A']], ['TP2', 'PAD', ['C']],
]
function board(rows = parts) {
  const pins = rows.flatMap(([refdes,, nets]) => nets.map(net => ({ refdes, net })))
  return { components: rows.map(([name, footprint], i) => ({ name, footprint, position: [i, i] })),
    pins, nets: [...new Set(pins.map(pin => pin.net))], shapes: [], units: 'mils', accuracy: 1 }
}
const source = { query: ({ refdes }) => ({ status: 'aligned', nearby: [{ ref: refdes === 'R2' || refdes === 'C2' ? 'U2' : 'U1' }] }) }
const op = { operation: 'layoutGroups' }

test('a resistor reaching an interface retains the local RC hint without exclusive assignment', () => {
  const data = board([...parts, ['J1', 'CON', ['E', 'GND', 'VCC']], ['R9', 'R0603', ['A', 'E']]])
  const drawing = { query: () => ({ status: 'aligned', nearby: [{ ref: 'J1' }, { ref: 'U1' }, { ref: 'C1' }] }) }
  const row = indexSnapshot(data, drawing)({ ...op, refdes: 'R9' }).items[0]
  assert.equal(row.relation, 'shared')
  assert.equal(row.hint, 'U1')
  assert.deepEqual(row.localRC, { peer: 'C1', net: 'A' })
})

test('layout evidence separates RC, shared returns, protection and mechanical constraints independently of PCB placement', () => {
  const q = indexSnapshot(board(), source)
  const result = q(op)
  assert.equal(result.total, parts.length)
  assert.equal(result.executable, false)
  assert.deepEqual(result.items, indexSnapshot(board([...parts].reverse()), source)(op).items)
  const row = refdes => q({ ...op, refdes }).items[0]
  assert.equal(row('R1').relation, 'strong')
  assert.equal(row('D1').relation, 'weak')
  assert.equal(row('C3').relation, 'shared')
  assert.deepEqual(row('C3').anchors, ['U1', 'U2'])
  assert.equal(row('C3').hint, 'U1')
  assert.equal(row('H1').relation, 'unresolved')
  assert.equal(row('TP1').relation, 'unresolved')
  assert.equal(q({ ...op, refdes: 'missing' }).status, 'not_found')
  assert.doesNotMatch(JSON.stringify(result), /position|token|bbox/)
})

test('a conflict cannot become a strong link; without drawings local links are advisory', () => {
  const conflict = { query: ({ refdes }) => refdes === 'R1' ? { status: 'conflict', issues: ['electrical_design_conflict'] } : source.query({ refdes }) }
  assert.equal(indexSnapshot(board(), conflict)({ ...op, refdes: 'R1' }).items[0].relation, 'unresolved')
  assert.equal(indexSnapshot(board())({ ...op, refdes: 'R1' }).items[0].relation, 'weak')
  const bridge = board([...parts, ['R3', 'R0603', ['A', 'C']]])
  assert.equal(indexSnapshot(bridge, source)({ ...op, refdes: 'R3' }).items[0].relation, 'shared')
})

test('repeated channels are an overlay, not a second assignment; pages cover each reference once', () => {
  const extra = Array.from({ length: 16 }, (_, i) => ['TP' + (i + 10), 'PAD', [i % 2 ? 'GND' : 'VCC']])
  const q = indexSnapshot(board([...parts, ...extra]), source)
  const first = q(op), second = q({ ...op, offset: first.nextOffset })
  assert.equal(first.nextOffset, 20)
  assert.equal(second.nextOffset, null)
  assert.equal(new Set([...first.items, ...second.items].map(x => x.refdes)).size, 28)
  assert.equal(first.families, 1)
  assert.equal(q({ ...op, refdes: 'U1' }).items[0].family, 1)
  first.items[0].anchors.push('fake')
  assert.doesNotMatch(JSON.stringify(q(op)), /fake/)
  const args = { ...op, snapshotId: '11111111-1111-4111-8111-111111111111' }
  const { input } = projectSnapshot()
  assert.ok(input.safeParse(args).success && input.safeParse({ ...args, refdes: 'U1' }).success)
  assert.equal(input.safeParse({ ...args, refdes: 'U1', offset: 1 }).success, false)
})
