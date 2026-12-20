import fs from 'node:fs'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
const [manualFile, candidateFile, groupsFile, outFile] = process.argv.slice(2)
assert.ok(manualFile && candidateFile && groupsFile && outFile)
const parse = file => {
  const rows = []
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line.trim() || /^(#|UUNITS)/.test(line)) continue
    const [ref, x, y, angle, mirror, footprint] = line.split('/').map(s => s.trim())
    if (!ref || !x || !y || !angle) continue
    rows.push({ ref, x: +x, y: +y, angle: +angle, side: mirror === 'm' ? 'bottom' : 'top', footprint })
  }
  return new Map(rows.map(row => [row.ref, row]))
}
const manual = parse(manualFile), candidate = parse(candidateFile), groups = JSON.parse(readFileSync(groupsFile, 'utf8'))
assert.equal(manual.size, candidate.size)
const items = []
for (const [ref, a] of manual) {
  const b = candidate.get(ref)
  assert.ok(b)
  const group = groups.items.find(item => item.refdes === ref)
  const dx = b.x - a.x, dy = b.y - a.y
  items.push({ ref, manual: a, candidate: b, delta: { x: dx, y: dy, distance: Math.hypot(dx, dy), angle: ((b.angle - a.angle + 540) % 360) - 180, sideChanged: a.side !== b.side }, relation: group?.relation ?? 'unresolved', family: group?.family ?? null })
}
const moved = items.filter(x => x.delta.distance > 1), rotated = items.filter(x => x.delta.angle !== 0), sideChanged = items.filter(x => x.delta.sideChanged)
const byRelation = Object.fromEntries(Object.entries(Object.groupBy(moved, x => x.relation)).map(([key, rows]) => [key, { count: rows.length, medianMil: rows.toSorted((a,b) => a.delta.distance-b.delta.distance)[Math.floor(rows.length/2)]?.delta.distance ?? 0 }]))
const result = { manualCount: manual.size, candidateCount: candidate.size, movedCount: moved.length, rotatedCount: rotated.length, sideChangedCount: sideChanged.length,
  maxMove: moved.toSorted((a,b) => b.delta.distance-a.delta.distance).slice(0, 20), rotations: rotated, byRelation,
  families: Object.groupBy(items, x => x.family ?? 'none') }
writeFileSync(outFile, JSON.stringify(result, null, 2), { flag: 'wx' })
console.log(JSON.stringify({ manual: manual.size, candidate: candidate.size, moved: moved.length, rotated: rotated.length, sideChanged: sideChanged.length, max: result.maxMove.slice(0, 5) }))
