/** Offline V5.6 comparisons. Never mix the two V5.4 probe-site sets. */
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {loadGlobal,checkResult} from './placement-v55-review.mjs'
import {matchProbes,gate} from './placement-v55.mjs'
import {measureTrial} from './placement-v54.mjs'
import {gridFor} from './placement-p3.mjs'
import {spatial} from './placement-v5.mjs'
import {attribute,optimize,replay,frontier} from './placement-v56.mjs'

const read=name=>JSON.parse(fs.readFileSync(`Power-V55/${name}.json`,'utf8'))

/** Replay the global seed and the probe-only control before using either as evidence. */
export async function inputs(){
  const e=await loadGlobal(),r=read('V55-report'),control=read('V55-probe-control')
  for(const v of [r,control])assert.equal(v.sourceHash,e.sourceHash)
  const matched=r.results.find(x=>x.mode==='matched')
  checkResult(e,r.seed.placements,matched)
  assert.deepEqual(matchProbes(e,e.start),control.placements)
  assert.deepEqual(measureTrial(e,control.placements),control.metrics)
  assert.deepEqual([e.metrics.crossings,e.joint.crossings,matched.after.crossings,control.metrics.crossings],[244,242,220,227])
  return {e,source:matched.refinement.placements,comparison:{global:matched.after,control:control.metrics}}
}

/** Check the whole projected tree independently and record lost and newly created intersections. */
export function diagnose(e,source,modules,r){
  const ps=replay(e,source,modules,r)
  const initial=e.proxy(e.start,{trace:true,segments:true}),trace=e.proxy(ps,{trace:true,segments:true})
  const spatialCheck=spatial(e.data,ps,trace)
  assert.deepEqual([trace.pads.length,trace.edges,trace.longNets.length],[363,283,80])
  assert.deepEqual([spatialCheck.crossings,spatialCheck.treeMm],[r.after.crossings,r.after.treeMm])
  const key=h=>JSON.stringify([h.pins.slice(0,2).sort(),h.pins.slice(2).sort()].sort())
  const difference=(a,b)=>a.hits.filter(h=>!b.hits.some(q=>key(h)===key(q)))
  const added=difference(trace,initial),removed=difference(initial,trace)
  assert.equal(initial.crossings+added.length-removed.length,trace.crossings)
  const changed=ps.flatMap((p,i)=>{
    const old=e.start[i]
    if(p.x===old.x&&p.y===old.y&&p.angle===old.angle)return []
    return [{ref:p.ref,from:old,to:p,mm:Math.hypot(p.x-old.x,p.y-old.y)*.0254}]
  })
  const networks=trace.longNets.map(n=>({net:n.net,mm:n.treeMil*.0254-r.base.lengths[n.net]}))
  assert.ok(networks.every(n=>n.mm<=1e-8))
  const sensitivity=[1.25,2.5,5].map(step=>({step,values:[initial,trace].map(t=>{
    const g=gridFor(t,125,90,step)
    return {peak:g.peak,p95:g.p95,maxCell:g.hotspots[0].crossings}
  })}))
  return {changed,added,removed,networks:networks.filter(n=>n.mm< -1e-8),sensitivity,vsJoint:gate(e.joint,r.after)}
}

if(import.meta.main){
  const out=process.argv[2]
  assert.ok(/^[\w-]+$/.test(out??'')&&!fs.existsSync(out),'Use a fresh offline directory')
  const {e,source,comparison}=await inputs(),begin=performance.now(),trials=[]
  for(const origin of ['fixed','joint']){
    const trial={...e,start:origin==='fixed'?e.start:e.jointStart}
    trial.metrics=measureTrial(trial,trial.start)
    const modules=attribute(trial,source),results=[]
    console.log(origin,modules.map(g=>[g.refs[0],g.extra?.length,g.metrics?.crossings,g.gate?.reason]))
    for(const profile of ['balanced','congestion','stable','robust']){
      const r=optimize(trial,source,modules,profile),diagnostics=diagnose(trial,source,modules,r)
      results.push({...r,diagnostics})
      console.log(JSON.stringify({origin,profile,steps:r.steps.map(s=>s.refs),cross:r.after.crossings,tree:r.after.treeMm,peak:r.after.peak,p95:r.after.p95,travel:r.after.travelMm,added:diagnostics.added.length,removed:diagnostics.removed.length,vsJoint:diagnostics.vsJoint.reason,networks:diagnostics.networks}))
    }
    const unique=results.filter((r,i)=>results.findIndex(q=>JSON.stringify(q.placements)===JSON.stringify(r.placements))===i)
    const keep=frontier(unique.map(r=>r.after)).map(m=>unique.find(r=>r.after===m).profile)
    if(!keep.includes('robust'))keep.push('robust')
    trials.push({origin,modules,results,keep})
  }
  const report={sourceHash:e.sourceHash,elapsedMs:performance.now()-begin,comparison,trials,
    scope:'Power only. Baseline labels identify starting site sets, not locked probe identities. No fixture, routing or DRC approval.'}
  fs.mkdirSync(out)
  fs.writeFileSync(`${out}/V56-report.json`,JSON.stringify(report,null,2)+'\n',{flag:'wx'})
  console.log(report.elapsedMs)
}
