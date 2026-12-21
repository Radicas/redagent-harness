/** V5.2–5.3 Power experiment: one rigid translation of the repeated channel pair. */
import assert from 'node:assert/strict'
import {evaluate,pose} from './placement-solver.mjs'
import {metrics,regression} from './placement-v4.mjs'
import {gridFor} from './placement-p3.mjs'
import {largeNets} from './placement-v45.mjs'

const core=['U3','C31','U4','C32']
const sum=xs=>xs.reduce((a,b)=>a+b,0)
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)
const pos=(ps,ref)=>ps.find(p=>p.ref===ref)

/** Both channels move together; shared R7/R8 participate only in the explicit six-part trial. */
export function translate({model,start,refs},dx,dy){
  assert.deepEqual(refs,refs.length===4?core:[...core,'R7','R8'])
  assert.ok(Number.isFinite(dx)&&Number.isFinite(dy))
  for(const ref of refs)assert.ok(model.parts.get(ref)?.locked===false && pos(start,ref)?.side==='top',ref)
  return start.map(p=>refs.includes(p.ref)?pose(model.parts.get(p.ref),p.x+dx,p.y+dy,p.angle,p.side):p)
}

/** Rebuild the entire rigid transform and check every frozen record and clearance. */
export function validate(e,ps){
  const origin=pos(e.start,'U3'),moved=pos(ps,'U3')
  assert.deepEqual(ps,translate(e,moved.x-origin.x,moved.y-origin.y))
  assert.deepEqual(evaluate(e.model,ps).violations,[])
}

/** Sample U3 destinations on an 80 mil displacement grid, keeping only moves toward J1 for both anchors. */
export function regions(e){
  assert.deepEqual(evaluate(e.model,e.start).violations,[])
  const j=pos(e.start,'J1'), anchors=['U3','U4'].map(r=>pos(e.start,r))
  const [l,b,r,t]=e.model.frame, origin=anchors[0], step=80, rows=[]
  for(let dx=Math.ceil((l-origin.x)/step)*step;dx<=r-origin.x;dx+=step){
    for(let dy=Math.ceil((b-origin.y)/step)*step;dy<=t-origin.y;dy+=step){
      if(!anchors.every(p=>distance({x:p.x+dx,y:p.y+dy},j)<distance(p,j)-1e-8))continue
      const ps=translate(e,dx,dy), violations=evaluate(e.model,ps).violations
      const blockers=new Set()
      for(const v of violations){
        if(v.kind!=='overlap')blockers.add(v.kind)
        else blockers.add(e.refs.includes(v.ref)?v.other:v.ref)
      }
      rows.push({dx,dy,legal:!violations.length,blockers:[...blockers].sort()})
    }
  }
  return rows
}

/** Report all regressions, not only the first rejection. */
export function failures(base,m){
  const reasons=[]
  for(const k of ['crossings','treeMm','maxCell','maxWindow','peak','p95','ground'])if(!(m[k]<=base[k]+1e-8))reasons.push(k)
  if(m.aligned<base.aligned)reasons.push('aligned')
  for(const k of ['centers','windows','outputs','channels'])if(base[k].some((v,i)=>!(m[k][i]<=v+1e-8)))reasons.push(k)
  if(regression(base,m) && !reasons.length)reasons.push('guard')
  if(sum(m.channels)>=sum(base.channels)-1e-7)reasons.push('noChannelGain')
  return reasons
}

/** Rank only non-regressing candidates, first by crossings, then tree length and local benefit. */
export function choose(base,candidates){
  return candidates.filter(m=>!failures(base,m).length).sort((a,b)=>a.crossings-b.crossings ||
    a.treeMm-b.treeMm || sum(a.channels)-sum(b.channels) || a.travelMm-b.travelMm)[0]??base
}

/** Measure the two V5 bridge legs per channel plus independent output-side MST totals. */
export function assess(e,ps){
  const trace=e.proxy(ps,{trace:true,large:true}),grid=gridFor(trace,125,90,2.5)
  const global=metrics(e.model,ps,grid,trace,e.targets,e.start)
  const large=largeNets(e,ps,trace.largePads)
  assert.deepEqual(large.map(n=>[n.net,n.pins]),[['GND_POWER',78]])
  assert.equal(trace.edges,283)
  const lengths=Object.fromEntries(trace.longNets.map(n=>[n.net,n.treeMil*.0254]))
  const channels=e.links.map(link=>sum(link.legs.map(leg=>{
    const pts=trace.pads.filter(p=>p.net===leg.net)
    const endpoints=leg.net===link.legs[0].net?['J1']:link.core
    const mid=pts.filter(p=>p.ref===link.ref)
    assert.equal(mid.length,1)
    const ds=pts.filter(p=>endpoints.includes(p.ref)).map(p=>Math.hypot(p.point[0]-mid[0].point[0],p.point[1]-mid[0].point[1])*.0254)
    assert.ok(ds.length)
    return Math.min(...ds)
  })))
  const outputs=[['PULSE_OUT','N16414639'],['CHECK_OUT','N16415007']].map(pair=>sum(pair.map(n=>lengths[n])))
  return {...global,ground:large[0].hpwlMm,channels,outputs,lengths}
}
