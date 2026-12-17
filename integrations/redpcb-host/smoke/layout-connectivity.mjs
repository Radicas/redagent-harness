/** Read-only research checks for a single pinned editor session. */
import assert from 'node:assert/strict'

/** Cross-check child pins against an independent inventory, without assuming one pad per pin.
 * @param evidence - Initial and final component reads, physical pins and children keyed by reference.
 * @param refdes - Exact reference in the same session.
 * @returns Deduplicated neighbors by shared network. Throws on conflicting evidence.
 */
export function connectivity({ components, final, pins, groups }, refdes) {
  const sort = rows => rows.toSorted((a, b) => a.name.localeCompare(b.name))
  assert.deepEqual(sort(components), sort(final), 'component inventory changed')
  const names = new Set(components.map(c => c.name))
  assert.equal(names.size, components.length, 'duplicate component')
  assert.ok(names.has(refdes), 'reference not found')
  assert.deepEqual(new Set(Object.keys(groups)), names, 'missing component readback')
  const remaining = new Map(pins.map(p => [p.token, p]))
  assert.equal(remaining.size, pins.length, 'duplicate physical pin')
  const nets = new Map()
  let noNetName = 0
  for (const [name, children] of Object.entries(groups)) {
    for (const pin of children) {
      assert.equal(pin.type, 'pin')
      assert.ok(typeof pin.token === 'string' && pin.token.length > 0)
      const physical = remaining.get(pin.token)
      assert.ok(physical && physical.type === 'pin', 'pin missing or assigned twice')
      assert.equal(pin.net, physical.net)
      assert.deepEqual(pin.bbox, physical.bbox)
      remaining.delete(pin.token)
      if (pin.net === null || pin.net === '') { noNetName++; continue }
      assert.equal(typeof pin.net, 'string')
      if (!nets.has(pin.net)) nets.set(pin.net, new Set())
      nets.get(pin.net).add(name)
    }
  }
  assert.equal(remaining.size, 0, 'unaccounted physical pins')
  const shared = [...nets].filter(([, members]) => members.has(refdes))
    .map(([net, members]) => ({ net, others: [...members].filter(n => n !== refdes).sort() }))
    .sort((a, b) => a.net.localeCompare(b.net, 'en'))
  return { refdes, componentCount: names.size, pinCount: pins.length, noNetName, namedNets: nets.size,
    neighborCount: new Set(shared.flatMap(row => row.others)).size, shared, scope: 'shared_net_only', snapshotAtomic: false }
}

/** Enumerate physical pins and component children without selecting anything in the editor.
 * @param call - Read-only dispatcher bound to one disposable design, returning structured content.
 * @param refdes - Exact component name.
 * @returns A non-atomic connectivity report. Rejects incomplete reads and stale inventories.
 */
export async function readConnectivity(call, refdes) {
  async function inventory() {
    const rows = []
    let total
    do {
      const page = await call('design_findbyname_query_v1', {
        object_type: 'component', name: '*', match_mode: 'wildcard', offset: rows.length, limit: 100,
      })
      total ??= page.total
      assert.ok(Number.isSafeInteger(total) && total > 0 && total <= 100000)
      assert.equal(page.total, total)
      assert.equal(page.offset, rows.length)
      assert.equal(page.objects.length, Math.min(100, total - rows.length))
      for (const row of page.objects) {
        assert.ok(row.type === 'component' && row.name && row.token && row.match_count === 1)
        rows.push(row)
      }
      assert.equal(page.has_more, rows.length < total)
    } while (rows.length < total)
    return rows
  }
  const components = await inventory()
  assert.ok(components.some(row => row.name === refdes), 'reference not found')
  const pins = [], seen = new Set(), groups = Object.create(null)
  let cursor = null, total, units, accuracy
  do {
    assert.ok(!seen.has(cursor), 'repeated cursor')
    seen.add(cursor)
    const p = await call('ecad_objects_list_v1', { filter: { types: ['pin'], nets: null }, region: { kind: 'all' },
      view: 'physical', detail: 'summary', group_mode: 'member', editable_only: false, selectable_only: false,
      locked: null, page_size: 150, cursor, order: 'canonical', max_objects: 100000 })
    total ??= p.total
    units ??= p.units
    accuracy ??= p.accuracy
    assert.ok(Number.isSafeInteger(total) && total >= 0 && total <= 100000 && units && Number.isInteger(accuracy))
    assert.equal(p.total, total)
    assert.equal(p.units, units)
    assert.equal(p.accuracy, accuracy)
    assert.deepEqual(p.unsupported_types, [])
    pins.push(...p.objects)
    cursor = p.next_cursor
    assert.ok(cursor === null || (typeof cursor === 'string' && cursor && p.objects.length && pins.length < total))
  } while (cursor !== null)
  assert.equal(pins.length, total)
  for (const c of components) {
    const p = await call('ecad_objects_children_v1', { token: c.token })
    assert.equal(p.units, units)
    assert.equal(p.accuracy, accuracy)
    assert.deepEqual(p.unsupported_types, [])
    assert.equal(p.next_cursor, null)
    assert.equal(p.objects.length, p.total)
    groups[c.name] = p.objects.filter(x => x.type === 'pin')
  }
  return connectivity({ components, final: await inventory(), pins, groups }, refdes)
}
