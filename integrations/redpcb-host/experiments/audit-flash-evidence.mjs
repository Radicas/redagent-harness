import assert from 'node:assert/strict'
import fs from 'node:fs'
import { join } from 'node:path'

const directory = process.argv[2]
const suffix = process.argv[3] ?? 'report'
assert.ok(['report', 'checked'].includes(suffix))
const capture = JSON.parse(fs.readFileSync(join(directory, 'snapshot.json'), 'utf8'))
const pins = capture.observed.filter(([name]) => name === 'pins').flatMap(([, page]) => page.objects)
const has = (refdes, net) => pins.some(pin => pin.pinRefdes === refdes && pin.net === net)
for (const id of ['A', 'B', 'C']) {
  const report = JSON.parse(fs.readFileSync(join(directory, `${id}.${suffix}.json`), 'utf8'))
  let checked = 0
  for (const item of report.items.filter(row => row.assessment === 'supported')) {
    assert.ok(has(item.refdes, item.net) && has(item.peer, item.net), `${id} item ${item.index}`)
    if (item.viaNet !== undefined) {
      assert.ok(has(item.peer, item.viaNet) && has(item.other, item.viaNet), `${id} item ${item.index} second net`)
    }
    checked++
  }
  console.log(id, checked)
}
