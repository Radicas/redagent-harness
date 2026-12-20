import assert from 'node:assert/strict'
import { pose, evaluate, costOf } from './placement-solver.mjs'

/** Count parallel passives sharing either center axis within the specified mil tolerance. */
export function alignedCount(model, placements, tolerance) {
  const passives = placements.filter(p => ['resistor', 'capacitor'].includes(model.parts.get(p.ref).group.role))
    .map(p => pose(model.parts.get(p.ref), p.x, p.y, p.angle))
  return passives.filter(a => passives.some(b => a !== b && a.angle % 180 === b.angle % 180 &&
    (Math.abs(a.mid[0] - b.mid[0]) <= tolerance || Math.abs(a.mid[1] - b.mid[1]) <= tolerance))).length
}

function objective(model, placements, { alignTol, routeWeight = 0, proxyFor }) {
  const geometry = evaluate(model, placements)
  if (geometry.violations.length) return { ...geometry, objective: Infinity }
  const positions = new Map(placements.map(p => [p.ref, pose(model.parts.get(p.ref), p.x, p.y, p.angle)]))
  let electrical = 0
  for (const { ref } of placements) {
    const current = positions.get(ref)
    positions.delete(ref)
    electrical += costOf(model, model.parts.get(ref), positions)(current)
    positions.set(ref, current)
  }
  const aligned = alignedCount(model, placements, alignTol)
  const route = routeWeight ? proxyFor(placements) : { crossings: 0, pairCrossings: 0 }
  const { crossings, pairCrossings } = route
  const penalty = (crossings * 30 + pairCrossings * 180) * routeWeight
  const score = geometry.score + electrical * .2 + penalty - aligned * 1800
  assert.ok(Number.isFinite(score))
  return { ...geometry, electrical, alignedCount: aligned, ...(routeWeight ? { crossings, pairCrossings } : {}), objective: score }
}

/**
 * @param model - Complete single-side trial with rectangular placement envelopes.
 * @param input - Feasible starting coordinates in mils, never modified.
 * @param options - Local grid, pass count, movable refs, alignment tolerance and optional weighted IPC proxy.
 * @returns Accepted coordinates and scores under one objective, including the initial pass baseline.
 */
export function optimizePlacement(model, input, options) {
  const { passes, step, alignTol, routeWeight = 0, refs } = options
  assert.ok(Number.isSafeInteger(passes) && passes >= 0 && Number.isFinite(step) && step > 0)
  assert.ok(Number.isFinite(alignTol) && alignTol >= 0 && Number.isFinite(routeWeight) && routeWeight >= 0)
  assert.ok(!routeWeight || typeof options.proxyFor === 'function', 'Weighted scoring requires proxyFor')
  assert.equal(input.length, model.parts.size)
  for (const p of input) assert.ok(model.parts.has(p.ref) && !model.parts.get(p.ref).locked)
  const selected = new Set(refs ?? input.map(p => p.ref))
  assert.ok([...selected].every(ref => model.parts.has(ref)))
  const trial = { ...model, nets: new Map([...model.nets].sort(([a], [b]) => a.localeCompare(b, 'en'))) }
  const placements = input.map(p => ({ ...p }))
  const before = objective(trial, placements, options)
  assert.equal(before.violations.length, 0)
  const history = [before.objective]
  const ordered = placements.filter(p => selected.has(p.ref)).sort((a, b) =>
    model.parts.get(b.ref).area - model.parts.get(a.ref).area || a.ref.localeCompare(b.ref, 'en', { numeric: true }))
  let after = before
  for (let pass = 0; pass < passes; pass++) {
    const radius = step / 2 ** pass, stride = Math.max(1, Math.round(radius / 2))
    for (const { ref } of pass % 2 ? ordered.toReversed() : ordered) {
      const index = placements.findIndex(p => p.ref === ref), prior = placements[index]
      let best = prior
      for (const angle of [0, 90, 180, 270]) {
        for (let dx = -radius; dx <= radius; dx += stride) {
          for (let dy = -radius; dy <= radius; dy += stride) {
            if (!dx && !dy && angle === prior.angle) continue
            const candidate = pose(model.parts.get(ref), prior.x + dx, prior.y + dy, angle)
            placements[index] = candidate
            const result = objective(trial, placements, options)
            if (result.objective < after.objective - 1e-7) {
              best = candidate
              after = result
            }
          }
        }
      }
      placements[index] = best
    }
    history.push(after.objective)
  }
  return { placements, before, after, history }
}
