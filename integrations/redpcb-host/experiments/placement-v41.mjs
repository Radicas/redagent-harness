/** Power V4.1: one single and one atomic pair at most, each measured against the same V4 scale. */
import assert from 'node:assert/strict'
import {pose,evaluate} from './placement-solver.mjs'
import {gridFor} from './placement-p3.mjs'
import {metrics,score,regression,verify} from './placement-v4.mjs'

const distance=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y)
const angles=[0,90,180,270]
const round=n=>Math.round(n*10)/10
const byRef=ps=>new Map(ps.map(p=>[p.ref,p]))
const key=p=>`${p.ref}.${p.pin}`

// Transfer only top-to-top vectors between matching numbered pads. No change to connectivity.
function manualHints(e,base,initial) {
  const manual=byRef(e.manual), current=byRef(base.placements)
  const pads=e.proxy(e.manual,{trace:true}).pads, projected=new Map(initial.pads.map(p=>[key(p),p]))
  const hints=[]
  for (const pin of pads) {
    if (!base.refs.includes(pin.ref) || manual.get(pin.ref).side!=='top') continue
    const length=p=>Math.hypot(p.point[0]-pin.point[0],p.point[1]-pin.point[1])
    const other=pads.filter(p=>p.net===pin.net && p.ref!==pin.ref && manual.get(p.ref).side==='top')
      .sort((a,b)=>length(a)-length(b) || key(a).localeCompare(key(b),'en'))[0]
    if (!other) continue
    const turn=current.get(other.ref).angle-manual.get(other.ref).angle
    const angle=(manual.get(pin.ref).angle+turn+360)%360
    if (!angles.includes(angle)) continue
    const [x,y]=projected.get(key(other)).point
    const dx=manual.get(pin.ref).x-other.point[0],dy=manual.get(pin.ref).y-other.point[1],a=turn*Math.PI/180
    const [u,v]=projected.get(key(pin)).point
    hints.push({ref:pin.ref,pin:key(pin),peer:key(other),net:pin.net,manualMil:length(other),v4Mil:Math.hypot(x-u,y-v),
      x:x+dx*Math.cos(a)-dy*Math.sin(a),y:y+dx*Math.sin(a)+dy*Math.cos(a),angle})
  }
  return hints
}

function proposals(e,base,hints) {
  const current=byRef(base.placements), origin=byRef(e.input), sets=new Map()
  const parts=e.model.parts, refs=base.refs.toSorted()
  const at=(ref,x,y,angle)=>pose(parts.get(ref),round(x),round(y),angle)
  function add(kind,...changes) {
    if (changes.some(q=>distance(q,origin.get(q.ref))>160 || distance(q,current.get(q.ref))>160 ||
      (!distance(q,current.get(q.ref)) && q.angle===current.get(q.ref).angle))) return
    const id=changes.map(q=>[q.ref,q.x,q.y,q.angle].join(':')).join('|')
    if (!sets.has(id)) sets.set(id,{kind,changes})
  }
  const shifts=[-40,-20,-10,-5,5,10,20,40].flatMap(n=>[[n,0],[0,n]])
  for (const ref of refs) {
    const p=current.get(ref)
    for (const hint of hints.filter(h=>h.ref===ref)) for (const step of [10,40,120]) {
      const f=Math.min(1,step/(distance(p,hint)||1))
      for (const angle of [hint.angle,p.angle]) add('manual',at(ref,p.x+(hint.x-p.x)*f,p.y+(hint.y-p.y)*f,angle))
    }
    for (const angle of angles) for (const [dx,dy] of [[0,0],...shifts]) add('single',at(ref,p.x+dx,p.y+dy,angle))
  }
  for (const [i,a] of refs.entries()) for (const b of refs.slice(i+1)) {
    const p=current.get(a),q=current.get(b)
    if (distance(p,q)>260) continue
    for (const u of angles) for (const v of angles) {
      add('swap',at(a,q.x,q.y,u),at(b,p.x,p.y,v))
      add('rotate',at(a,p.x,p.y,u),at(b,q.x,q.y,v))
    }
    for (const [dx,dy] of shifts) for (const sign of [1,-1]) {
      add(sign===1?'translate':'spread',at(a,p.x+dx,p.y+dy,p.angle),at(b,q.x+sign*dx,q.y+sign*dy,q.angle))
    }
    for (const h of hints.filter(t=>t.ref===a || t.ref===b)) {
      const anchor=current.get(h.ref),f=Math.min(1,20/(distance(h,anchor)||1))
      const dx=(h.x-anchor.x)*f,dy=(h.y-anchor.y)*f
      add('manualPair',at(a,p.x+dx,p.y+dy,p.angle),at(b,q.x+dx,q.y+dy,q.angle))
    }
  }
  return sets.values()
}

/** A follow-up cannot undo a protected gain even when its aggregate score improves. */
export function canFollow(base,first,next) {
  return !regression(first,next) && score(next,base)<score(first,base)-1e-8
}

/** Compare singles and pairs at the same starting point. Count each unique proposal once. */
export function search(e,base) {
  const {trace:initial,final:grid}=verify(e,base)
  const input=base.placements, targets=base.targets, hints=manualHints(e,base,initial)
  const before=metrics(e.model,input,grid,initial,targets,input), start=score(before,before)
  const counts={}, byKind={}, best={single:null,pair:null}
  let tried=0, winner=null
  function assess(kind,changes) {
    const updated=byRef(changes), ps=input.map(p=>updated.get(p.ref)??p)
    const violation=evaluate(e.model,ps).violations[0]
    if (violation) return violation.kind
    const trace=e.proxy(ps,{trace:true})
    if (trace.crossings>before.crossings) return 'crossings'
    if (trace.treeMil*.0254>before.treeMm+1e-9) return 'treeMm'
    const m=metrics(e.model,ps,gridFor(trace,125,90,2.5),trace,targets,input)
    const reason=regression(before,m)
    if (reason) return reason
    const value=score(m,before)
    if (!(value<start-1e-8)) return 'score'
    const type=changes.length===1?'single':'pair', candidate={kind,changes,metrics:m,score:value}
    if (!best[type] || value<best[type].score-1e-8) best[type]=candidate
    if (!winner || value<winner.score-1e-8) winner=candidate
    return 'improving'
  }
  for (const {kind,changes} of proposals(e,base,hints)) {
    tried++
    const reason=assess(kind,changes), row=byKind[kind]??={}
    counts[reason]=(counts[reason]??0)+1
    row[reason]=(row[reason]??0)+1
  }
  const steps=winner?[winner]:[]
  const other=winner===best.single?best.pair:best.single
  if (winner && other && other.changes.every(q=>!winner.changes.some(p=>p.ref===q.ref))) {
    const combined=byRef([...winner.changes,...other.changes])
    const ps=input.map(p=>combined.get(p.ref)??p)
    if (!evaluate(e.model,ps).violations.length) {
      const t=e.proxy(ps,{trace:true}), m=metrics(e.model,ps,gridFor(t,125,90,2.5),t,targets,input)
      if (canFollow(before,winner.metrics,m)) steps.push({...other,metrics:m,score:score(m,before)})
    }
  }
  const moves=steps.flatMap(s=>s.changes), updated=byRef(moves)
  const placements=input.map(p=>updated.get(p.ref)??p)
  const trace=e.proxy(placements,{trace:true}), final=gridFor(trace,125,90,2.5)
  const after=metrics(e.model,placements,final,trace,targets,input)
  assert.deepEqual(after,steps.at(-1)?.metrics??before)
  assert.equal(regression(before,after),null)
  assert.equal(score(after,before),steps.at(-1)?.score??start)
  assert.equal(Object.values(counts).reduce((s,n)=>s+n,0),tried)
  return {refs:base.refs,targets,before,after,hints,counts,byKind,tried,best,kind:steps.map(s=>s.kind).join('+')||'unchanged',
    moves,steps,history:[start,...steps.map(s=>s.score)],placements}
}

/** Recompute fixed-window metrics and compare the two unordered edges of each crossing. */
export function audit(e,base,r) {
  const {trace:prior,final:grid}=verify(e,base)
  const moves=byRef(r.moves)
  assert.ok(moves.size<=3 && moves.size===r.moves.length && r.steps.length<=2)
  assert.deepEqual(r.steps.flatMap(s=>s.changes),r.moves)
  assert.equal(new Set(r.steps.map(s=>s.changes.length)).size,r.steps.length)
  assert.equal(r.placements.length,base.placements.length)
  for (const [i,p] of r.placements.entries()) {
    const old=base.placements[i]
    assert.equal(p.ref,old.ref)
    if (!moves.has(p.ref)) assert.deepEqual(p,old,`Frozen: ${p.ref}`)
    else {
      assert.ok(base.refs.includes(p.ref) && distance(p,e.input[i])<=160 && distance(p,old)<=160)
      assert.deepEqual(p,moves.get(p.ref))
      assert.deepEqual(p,pose(e.model.parts.get(p.ref),p.x,p.y,p.angle))
    }
  }
  assert.ok([...moves.keys()].every(ref=>base.refs.includes(ref)))
  const trace=e.proxy(r.placements,{trace:true}),final=gridFor(trace,125,90,2.5)
  assert.deepEqual(r.before,metrics(e.model,base.placements,grid,prior,base.targets,base.placements))
  assert.deepEqual(r.after,metrics(e.model,r.placements,final,trace,base.targets,base.placements))
  assert.equal(regression(r.before,r.after),null)
  const history=[score(r.before,r.before)]
  let replay=base.placements, prev=r.before
  for (const step of r.steps) {
    assert.ok([1,2].includes(step.changes.length))
    const updates=byRef(step.changes)
    replay=replay.map(p=>updates.get(p.ref)??p)
    const t=e.proxy(replay,{trace:true})
    const m=metrics(e.model,replay,gridFor(t,125,90,2.5),t,base.targets,base.placements)
    assert.ok(canFollow(r.before,prev,m))
    assert.deepEqual(m,step.metrics)
    assert.equal(score(m,r.before),step.score)
    history.push(step.score)
    prev=m
  }
  assert.deepEqual(replay,r.placements)
  assert.deepEqual(r.history,history)
  const id=h=>JSON.stringify([h.pins.slice(0,2).sort(),h.pins.slice(2).sort()].sort())
  function difference(a,b) {
    const seen=new Set(b.hits.map(id))
    return a.hits.filter(h=>!seen.has(id(h)))
  }
  const removed=difference(prior,trace),added=difference(trace,prior)
  assert.equal(prior.crossings-removed.length+added.length,trace.crossings)
  const sensitivity=[1.25,2.5,5].map(step=>({step,values:[prior,trace].map(t=>{
    const g=gridFor(t,125,90,step)
    return {peak:g.peak,p95:g.p95,maxCell:g.hotspots[0]?.crossings??0}
  })}))
  return {removed,added,sensitivity}
}
