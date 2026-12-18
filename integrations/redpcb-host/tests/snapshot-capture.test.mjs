import assert from 'node:assert/strict'
import test from 'node:test'
import { captureSnapshot, captureSteps, snapshotCalls, snapshotTools } from '../capabilities/snapshot-capture.js'

const path = 'C:/boards/lab.rpcb'
const bbox = [[0, 0], [1, 1]]
const pin = { type: 'pin', token: 'sel-pin-00000002', net: 'VCC', locked: true, bbox }
const component = { type: 'component', name: 'U1', token: 'sel-component-00000001', match_count: 1,
  units: 'mils', locatable: true, locatable_count: 1, position: [1, 1], rotation: 90, side: 'top', footprint: 'QFN', bbox }
const net = { ...component, type: 'net', name: 'VCC', token: 'sel-net-00000003', position: null,
  rotation: null, side: null, footprint: null }
const shape = { ...pin, type: 'shape', token: 'sel-shape-00000004', subclass: 'ROUTE KEEPOUT/TOP', net: null }
const frame = { x0: -10, y0: 0, x1: 59055, y1: 39370 }
const page = objects => ({ units: 'mils', accuracy: 1, total: objects.length, next_cursor: null, unsupported_types: [], objects })

function fixture(change = () => {}) {
  const counts = {}
  const requests = []
  async function read(step, patch) {
    requests.push([step, patch])
    counts[step] = (counts[step] ?? 0) + 1
    const reply = structuredClone({
      design: { design: { open: true, name: 'lab' } }, settings: { unit: 'mils', accuracy: 1 },
      alignment: { status: 'success', data: { operation: 'get_auto_center_align_infos', design_modified: false,
        result: { boardOutline: frame } } },
      components: { total: 1, has_more: false, offset: 0, objects: [component] },
      nets: { total: 1, has_more: false, offset: 0, objects: [net] },
      pins: page([pin]), shapes: page([shape]), children: page([pin]),
    }[step])
    change(step, reply, patch, counts[step])
    return reply
  }
  return { read, requests }
}

test('capture uses only scoped reads, yields after each read and strips all editor handles', async () => {
  const f = fixture()
  const generator = captureSteps(f.read, path)
  const calls = snapshotCalls()
  assert.deepEqual(Object.keys(calls).sort(), Object.keys(snapshotTools).sort())
  assert.deepEqual(calls.pins.filter.types, ['pin'])
  assert.deepEqual(calls.shapes.filter.types, ['shape'])
  assert.equal(calls.children.token, component.token)
  let result
  for (let i = 0; i < 25; i++) {
    const r = await generator.next()
    if (r.done) { result = r.value; break }
    assert.equal(f.requests.length, i + 1)
    assert.equal(f.requests.at(-1)[0], r.value)
  }
  assert.deepEqual(result, { designName: 'lab', units: 'mils', accuracy: 1, placementBounds: [[-1, 0], [5905.5, 3937]],
    components: [{ name: 'U1', position: [1, 1], side: 'top', rotation: 90, footprint: 'QFN', bbox, locatable: true }],
    nets: ['VCC'], pins: [{ refdes: 'U1', net: 'VCC', bbox, locked: true }],
    shapes: [{ subclass: shape.subclass, net: null, bbox, locked: true }] })
  assert.deepEqual(f.requests.filter(([s]) => s === 'children'), [['children', { token: component.token }]])
  assert.doesNotMatch(JSON.stringify(result), /sel-|token/)
})

test('capture distinguishes an absent placement box and an unlocatable part from a zero coordinate', async () => {
  const f = fixture((step, data) => {
    if (step === 'alignment') data.data.result.boardOutline = null
    if (step === 'components') Object.assign(data.objects[0], { position: null, bbox: null,
      locatable: false, locatable_count: 0, side: null, footprint: null, rotation: null })
    if (step === 'pins' || step === 'children') data.objects[0].net = ''
  })
  const result = await captureSnapshot(f.read, path)
  assert.equal(result.placementBounds, null)
  assert.equal(result.components[0].position, null)
  assert.equal(result.pins[0].net, null)
})

test('batch pin ownership skips per-component reads only when the full inventory agrees', async () => {
  const f = fixture((step, data) => {
    if (step === 'pins') data.objects[0].pinRefdes = 'U1'
  })
  const result = await captureSnapshot(f.read, path)
  assert.equal(result.pins[0].refdes, 'U1')
  assert.equal(f.requests.some(([step]) => step === 'children'), false)
  for (const owner of ['other', '', null]) {
    const bad = fixture((step, data) => { if (step === 'pins') data.objects[0].pinRefdes = owner })
    await assert.rejects(captureSnapshot(bad.read, path))
  }
  const changed = fixture((step, data, _, n) => {
    if (step === 'pins') data.objects[0].pinRefdes = n === 1 ? 'U1' : 'other'
  })
  await assert.rejects(captureSnapshot(changed.read, path), /snapshot_inventory_changed/)
})

test('optional board geometry preserves ordered cutouts and rejects open or changed loops', async () => {
  const loops = [[[0,0,10,0,0,0,0],[10,0,10,10,0,0,0],[10,10,0,10,0,0,0],[0,10,0,0,0,0,0]], [[3,3,4,3,360,3,3]]]
  const sample = async mutate => {
    const f = fixture()
    let n = 0
    return captureSnapshot((step, patch) => {
      if (step !== 'outline') return f.read(step, patch)
      const data = { units: 'mils', accuracy: 1, loops: structuredClone(loops) }
      mutate?.(data, ++n)
      return data
    }, path, true)
  }
  assert.deepEqual((await sample()).loops, loops)
  await assert.rejects(sample(d => { d.loops[0][0][2]++ }))
  await assert.rejects(sample(d => { d.units = 'inches' }))
  await assert.rejects(sample((d, n) => { if (n === 2) d.loops.pop() }))
})

test('a denied optional outline read keeps the inventories without publishing loops', async () => {
  const f = fixture()
  const read = thrown => (step, patch) => {
    if (step !== 'outline') return f.read(step, patch)
    throw Object.assign(new Error('denied'), thrown)
  }
  const result = await captureSnapshot(read({ capabilityReason: 'tool_denied_or_failed' }), path, true)
  assert.equal(result.loops, undefined)
  assert.equal(result.components.length, 1)
  assert.equal(result.pins.length, 1)
  await assert.rejects(captureSnapshot(read({ capabilityReason: 'cancelled_or_timed_out' }), path, true))
  await assert.rejects(captureSnapshot(read({ capabilityReason: 'binding_or_deadline_changed' }), path, true))
})

test('both passes follow editor cursors and offsets without leaking unrelated patches', async () => {
  const f = fixture((step, data, patch) => {
    if (step === 'nets') {
      const offset = patch.offset
      const objects = Array.from({ length: 201 }, (_, i) => ({ ...net, name: 'N' + i, token: `sel-net-${String(i).padStart(8, '0')}` }))
      objects[0].name = 'VCC'
      Object.assign(data, { total: 201, offset, has_more: offset === 0, objects: objects.slice(offset, offset + 200) })
    }
    if (step === 'shapes') {
      data.total = 2
      if (patch.cursor === null) data.next_cursor = 'more'
      else data.objects[0].token = 'sel-shape-00000005'
    }
  })
  const result = await captureSnapshot(f.read, path)
  assert.equal(result.nets.length, 201)
  assert.equal(result.shapes.length, 2)
  assert.deepEqual(f.requests.filter(([s]) => s === 'shapes').map(([, p]) => p),
    [{ cursor: null }, { cursor: 'more' }, { cursor: null }, { cursor: 'more' }])
})

test('rejects stale settings, inventories, page errors, missing pins and mismatched child geometry', async () => {
  for (const [target, mutate, occurrence = 1] of [
    ['design', v => { v.design.name = 'elsewhere' }, 2], ['settings', v => { v.unit = 'inches' }, 2],
    ['alignment', v => { v.data.result.boardOutline.x1++ }, 2], ['alignment', v => { v.data.design_modified = true }],
    ['components', v => { v.objects[0].position[0]++ }, 2], ['nets', v => { v.objects[0].name = 'other' }, 2],
    ['pins', v => { v.objects[0].locked = false }, 2], ['shapes', v => { v.objects[0].subclass = 'other' }, 2],
    ['components', v => { v.total = 100000 }], ['components', v => { v.offset = 100 }],
    ['components', v => { v.objects[0].position[0] = 0.05 }], ['nets', v => { v.has_more = true }],
    ['nets', v => { v.objects[0].name = 'other' }], ['pins', v => { v.unsupported_types = ['pin'] }],
    ['pins', v => { v.accuracy = 2 }], ['shapes', v => { v.objects[0].bbox = [[3, 3], [2, 2]] }],
    ['shapes', v => { v.total = 2 }], ['shapes', v => { v.next_cursor = 'more' }],
    ['children', v => { v.objects = []; v.total = 0 }], ['children', v => { v.next_cursor = 'more' }],
    ['children', v => { v.objects.push(v.objects[0]); v.total++ }], ['children', v => { v.objects[0].net = null }],
    ['children', v => { v.objects[0].bbox = [[1, 2], [3, 4]] }], ['children', v => { v.objects[0].token = 'sel-pin-11111111' }],
  ]) {
    const f = fixture((s, v, _, n) => { if (s === target && occurrence === n) mutate(v) })
    await assert.rejects(captureSnapshot(f.read, path), Error, `${target} ${mutate}`)
  }
})
