/** Offline Power refinement. All geometry is in mils except the P3 grid and reported distances. */
import assert from 'node:assert/strict'
import {pose,evaluate} from './placement-solver.mjs'
import {measure} from './placement-v2.mjs'
import {gridFor} from './placement-p3.mjs'

const near = (a,b) => Math.max(Math.abs(a.x-b.x),Math.abs(a.y-b.y)) <= 2.5
const sum = values => values.reduce((a,b)=>a+b,0)
const distance = (p,q) => Math.hypot(p.x-q.x,p.y-q.y)

function shortlist(model,ipc,grid,targets) {
  const counts = new Map()
  for (const cell of grid.cells) {
    if (!targets.some(h=>near(h,cell))) continue
    for (const hit of cell.hits) for (const ref of hit.refs) counts.set(ref,(counts.get(ref)??0)+1)
  }
  return [...counts.keys()].filter(ref=>{
    const {locked,footprint,group:g} = model.parts.get(ref)
    const pins = ipc.filter(p=>p.ref===ref)
    return locked===false && /^R\d+$/.test(ref) && /^R(0402|0603|0805|1206)$/.test(footprint) &&
      g.role==='resistor' && ['strong','shared','weak'].includes(g.relation) && g.issues?.length===0 &&
      pins.length===2 && pins.every(p=>p.net && p.net!=='N/C') && pins[0].net!==pins[1].net
  }).sort((a,b)=>counts.get(b)-counts.get(a) || a.localeCompare(b,'en',{numeric:true})).slice(0,20)
}

/** Keep the same three windows even when their ranks change; also scan every 3×3 window. */
export function metrics(model,placements,grid,trace,targets,input) {
  const m = measure(model,placements)
  assert.deepEqual(m.violations,[])
  return {...windowMetrics(grid,targets),crossings:trace.crossings,treeMm:trace.treeMil*.0254,peak:grid.peak,p95:grid.p95,
    aligned:m.alignedCount,probeRows:m.probeRows,travelMm:sum(placements.map((p,i)=>distance(p,input[i])))*.0254}
}

/** Fixed P3 centers and sliding 3×3 maxima, independent of the mounting side. */
export function windowMetrics(grid,targets) {
  assert.equal(grid.step,2.5)
  const windows = new Array(grid.cells.length).fill(0)
  for (const [i,c] of grid.cells.entries()) {
    if (!c.crossings) continue
    for (let y=-1;y<=1;y++) for (let x=-1;x<=1;x++) {
      const j = i+y*grid.cols+x
      if (grid.cells[j] && near(c,grid.cells[j])) windows[j]+=c.crossings
    }
  }
  return {
    maxCell:grid.hotspots[0]?.crossings??0,maxWindow:Math.max(...windows),
    windows:targets.map(h=>windows[h.y/grid.step*grid.cols+h.x/grid.step]),
    centers:targets.map(h=>grid.cells[h.y/grid.step*grid.cols+h.x/grid.step].crossings)}
}

/** No improvement in a global total buys a regression in the protected local metrics. */
export function acceptable(a,b) {
  return !regression(a,b)
}

/** First failed V4 guard, in stable diagnostic order. */
export function regression(a,b) {
  for (const k of ['crossings','maxCell','maxWindow','treeMm','peak','p95']) if (!(b[k]<=a[k]+1e-9)) return k
  if (!(b.aligned>=a.aligned)) return 'aligned'
  for (const k of ['windows','centers']) if (a[k].some((n,i)=>!(b[k][i]<=n))) return k
  return null
}

/** Normalize all candidates to a single fixed reference placement. */
export function score(m,base) {
  const ratio = k=>m[k]/(base[k]||1)
  return 4*ratio('crossings')+2*ratio('maxCell')+ratio('maxWindow')+ratio('treeMm')+ratio('peak')+ratio('p95')+
    2*sum(m.windows)/Math.max(1,sum(base.windows))+sum(m.centers)/Math.max(1,sum(base.centers))+
    (base.aligned-m.aligned)/Math.max(1,base.aligned)+.001*m.travelMm
}

function candidates(part,prior,origin,positions,pads,radius) {
  const choices = new Map()
  for (const angle of [0,90,180,270]) {
    function add(x,y) {
      const q = pose(part,Math.round(x*10)/10,Math.round(y*10)/10,angle)
      if (distance(q,origin)<=160 && (distance(q,prior)>0 || angle!==prior.angle)) choices.set(`${q.x}:${q.y}:${angle}`,q)
    }
    for (const dx of [-radius,-radius/2,0,radius/2,radius]) {
      for (const dy of [-radius,-radius/2,0,radius/2,radius]) add(prior.x+dx,prior.y+dy)
    }
    const [ox,oy] = pose(part,0,0,angle).mid
    for (const p of positions) {
      if (p.ref===prior.ref || distance(p,prior)>260 || !/^[RC]\d+$/.test(p.ref)) continue
      if (Math.abs(p.mid[0]-ox-prior.x)<=radius) add(p.mid[0]-ox,prior.y)
      if (Math.abs(p.mid[1]-oy-prior.y)<=radius) add(prior.x,p.mid[1]-oy)
    }
    for (const pin of pads.filter(p=>p.ref===prior.ref)) {
      const peers = pads.filter(p=>p.net===pin.net && p.ref!==prior.ref)
      const d = p=>Math.hypot(p.point[0]-pin.point[0],p.point[1]-pin.point[1])
      const target = peers.sort((a,b)=>d(a)-d(b))[0]
      if (!target || !d(target)) continue
      const scale = Math.min(1,radius/d(target))
      add(prior.x+(target.point[0]-pin.point[0])*scale,prior.y+(target.point[1]-pin.point[1])*scale)
    }
  }
  return choices.values()
}

/**
 * @param experiment - Frozen model, full V3 input, IPC records and the same traced proxy as P3.
 * @returns Two bounded passes, or unchanged input if no guarded improvement exists.
 */
export function refine({model,input,ipc,proxy}) {
  assert.deepEqual(evaluate(model,input).violations,[])
  const placements = structuredClone(input)
  const initial = proxy(input,{trace:true}), grid = gridFor(initial,125,90,2.5)
  const targets = grid.hotspots.slice(0,3), refs = shortlist(model,ipc,grid,targets)
  const before = metrics(model,input,grid,initial,targets,input)
  const history = [score(before,before)], moves = []
  let after = before, tried = 0, feasible = 0
  for (const radius of [120,20]) for (const ref of refs) {
    const i = placements.findIndex(p=>p.ref===ref), prior = placements[i]
    const positions = placements.map(p=>pose(model.parts.get(p.ref),p.x,p.y,p.angle))
    const pads = proxy(placements,{trace:true}).pads
    let best = prior, minimum = history.at(-1), accepted = after
    for (const q of candidates(model.parts.get(ref),prior,input[i],positions,pads,radius)) {
      tried++
      const next = placements.with(i,q)
      if (evaluate(model,next).violations.length) continue
      feasible++
      const trace = proxy(next,{trace:true})
      if (trace.crossings>after.crossings || trace.treeMil*.0254>after.treeMm+1e-9) continue
      const trial = metrics(model,next,gridFor(trace,125,90,2.5),trace,targets,input)
      if (!acceptable(after,trial)) continue
      const value = score(trial,before)
      if (value<minimum-1e-8) { best=q; minimum=value; accepted=trial }
    }
    if (best===prior) continue
    placements[i]=best
    after=accepted
    history.push(minimum)
    moves.push({ref,radius,from:prior,to:best,metrics:after,score:minimum})
  }
  return {refs,targets,before,after,history,moves,tried,feasible,placements}
}

/** Rebuild the allowlist, geometry, topology and score independently of the search history. */
export function verify({model,input,ipc,proxy},result) {
  const initial = proxy(input,{trace:true}), grid = gridFor(initial,125,90,2.5)
  const targets = grid.hotspots.slice(0,3), refs = shortlist(model,ipc,grid,targets)
  assert.deepEqual(result.refs,refs)
  assert.deepEqual(result.targets,targets)
  for (const [i,p] of result.placements.entries()) {
    assert.equal(p.ref,input[i].ref)
    if (!refs.includes(p.ref)) assert.deepEqual(p,input[i],`Frozen: ${p.ref}`)
    else if (distance(p,input[i]) || p.angle!==input[i].angle) {
      assert.ok(distance(p,input[i])<=160)
      assert.deepEqual(p.box,pose(model.parts.get(p.ref),p.x,p.y,p.angle).box)
    }
  }
  const trace = proxy(result.placements,{trace:true}), final = gridFor(trace,125,90,2.5)
  const before = metrics(model,input,grid,initial,targets,input)
  const after = metrics(model,result.placements,final,trace,targets,input)
  assert.deepEqual(before,result.before)
  assert.deepEqual(after,result.after)
  assert.ok(acceptable(before,after))
  assert.equal(result.history[0],score(before,before))
  assert.equal(result.history.at(-1),score(after,before))
  assert.ok(result.history.every((v,i,h)=>!i || v<h[i-1]))
  return {initial,trace,grid,final}
}
