import assert from 'node:assert/strict'
import test from 'node:test'
import { alignSchematic } from '../capabilities/schematic-alignment.js'
import { projectSnapshot } from '../capabilities/project-snapshot.js'

const ref = 'C1'
const instance = '@A:INS1@LIB.C'
const files = {
  placements: 'Item,Reference,Part,SchematicName,Sheet,Library,X,Y\n1,C1,1u,S/PAGE1,1,L,0,2\n2,J4,CON,S/PAGE2,2,L,1,2',
  parts: `PART_NAME\n C1 'CAP':;\nSECTION_NUMBER 1\n '${instance}':\n P_PATH='@a:page1_ins1@lib',`,
  chips: "primitive 'CAP';\n pin\n 'A':\n PIN_NUMBER='(1)';\n PINUSE='UNSPEC';\n end_pin;\n body\n PART_NAME='Cap';\n JEDEC_TYPE='0603';\n VALUE='1u';\n end_body;\nend_primitive;",
  nets: `NET_NAME\n'VCC'\nNODE_NAME C1 1\n '${instance}':\n 'A':;`,
}
const board = { components: [{ name: ref, footprint: '0603' }], pins: [{ refdes: ref, net: 'VCC' }] }

test('component queries use capture-time schematic evidence and never reuse a different design', async () => {
  const ctx = { designPath: 'C:/test/a.rpcb', session: {}, assignment: 'test', live: () => true }
  let source = files
  const method = projectSnapshot(async function* () {
    return { ...board, designName: 'a', units: 'mils', accuracy: 1, nets: ['VCC'], shapes: [], placementBounds: null }
  }, 40, async path => path === 'C:/test/a.rpcb' ? source : undefined)
  const run = (operation, snapshotId) => method.query({ operation, snapshotId, refdes: ref }, null, ctx)
  const first = await run('capture')
  assert.equal(first.schematic.status, 'available')
  source = { ...files, nets: files.nets.replace('VCC', 'OTHER') }
  const profile = (await run('component', first.snapshotId)).schematic
  assert.equal(profile.designValue, '1u')
  assert.equal(profile.logicalPins[0].name, 'A')
  assert.deepEqual(profile.nearby, [])
  assert.equal((await run('validate', first.snapshotId)).reason, 'snapshot_changed')
  const changed = await run('capture')
  assert.equal(changed.schematic.status, 'alignment_failed')
  assert.equal((await run('component', changed.snapshotId)).schematic.designValue, undefined)
  ctx.designPath = 'C:/other/a.rpcb'
  assert.equal((await run('component', changed.snapshotId)).reason, 'snapshot_unavailable')
  assert.equal((await run('capture')).schematic, undefined)
})

test('joins by reference and compares network multiplicities, not physical pin numbers', () => {
  const data = alignSchematic(files, board)
  assert.deepEqual(data.profile(ref).issues, [])
  assert.equal(data.profile(ref).pins[0].name, 'A')
  assert.equal(data.profile(ref).placement.x, 0)
  assert.deepEqual(data.profile('J4').issues, ['missing_part', 'missing_pcb'])
  assert.equal(data.profile('absent'), undefined)
  assert.equal(data.bom.length, 1)
  assert.deepEqual(alignSchematic(files, { ...board, pins: [...board.pins, ...board.pins] }).profile(ref).issues, ['network_mismatch'])
})

test('rejects ambiguous records, broken joins and invalid coordinates rather than guessing', () => {
  for (const patch of [{ parts: files.parts + '\n' + files.parts }, { nets: files.nets.replace('INS1', 'INS9') },
    { nets: files.nets.replace('C1 1', 'C1 2') }, { placements: files.placements.replace('0,2', ',2') },
    { nets: files.nets + '\n' + files.nets }, { chips: '' }]) assert.throws(() => alignSchematic({ ...files, ...patch }, board))
})

test('separates unconnected pins and flags page, value and footprint conflicts', () => {
  const data = alignSchematic({ ...files, nets: files.nets.replace('VCC', 'NC'), placements: files.placements.replace('1u,S/PAGE1,1', '2u,S/PAGE2,2') },
    { components: [{ name: ref, footprint: '0805' }], pins: [{ refdes: ref, net: null }] })
  assert.deepEqual(data.profile(ref).issues, ['page_mismatch', 'value_mismatch', 'footprint_mismatch'])
  assert.equal(data.profile(ref).pins[0].net, null)
})

const warning = '#1 WARNING(ORCAP-36038): "No_connect" property on Pin "C1.1" ignored for C1: S, PAGE1 (0, 2). Connecting pin to net "VCC".'

test('an ignored no-connect flag marks only the affected pin and preserves the exported net', () => {
  const data = alignSchematic({ ...files, log: `WARNING(ORCAP-36006): renamed\r\n${warning}` }, board)
  const row = data.profile(ref)
  assert.deepEqual(row.issues, ['electrical_design_conflict'])
  assert.equal(row.pins[0].net, 'VCC')
  assert.deepEqual(row.pins[0].conflict, { label: '电气设计冲突', code: 'ORCAP-36038', line: 2, reportedNet: 'VCC' })
  assert.equal(data.conflicts.find(item => item.ref === ref).electrical[0].number, '1')
  assert.equal(data.profile('J4').status, 'pending')
  assert.equal(data.logChecked, true)
  assert.equal(alignSchematic(files, board).logChecked, false)
})

test('inconsistent or malformed warnings stay visible without overwriting pin evidence', () => {
  const data = alignSchematic({ ...files, log: [warning.replace('VCC', 'GND'), warning.replace('C1.1', 'C1.2'), 'WARNING(ORCAP-36038): incomplete'].join('\n') }, board)
  assert.equal(data.profile(ref).pins[0].net, 'VCC')
  assert.equal(data.profile(ref).pins[0].conflict, undefined)
  assert.deepEqual(data.unmatchedWarnings.map(item => item.line), [1, 2, 3])
})

test('case-only footprint differences retain original labels and library names do not override design values', () => {
  const data = alignSchematic({ ...files, chips: files.chips.replace('0603', '0603led').replace("'Cap'", "'Template'") },
    { ...board, components: [{ name: ref, footprint: '0603LED' }] })
  assert.deepEqual(data.profile(ref).issues, [])
  assert.equal(data.profile(ref).component.footprint, '0603led')
  assert.equal(data.profile(ref).pcbFootprint, '0603LED')
  assert.equal(data.bom[0].libraryPart, 'Template')
  assert.equal(data.bom[0].designValue, '1u')
})
