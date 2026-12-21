/** Verify the Power comparison from archived JSON, IPC and position records only. */
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {loadTrial} from './placement-v4-review.mjs'
import {audit} from './placement-v41.mjs'
import {describe} from './placement-v42.mjs'
import {contacts,review,policy} from './placement-v44.mjs'
import {largeNets,run,check} from './placement-v45.mjs'
import {regression} from './placement-v4.mjs'

const read=p=>JSON.parse(fs.readFileSync(p,'utf8'))

/** Rebuild the allowlist from the same-source manual overlap evidence. */
export async function loadExperiment(){
  const e=await loadTrial(),v4=read('Power-V4-preview/V4-report.json'),v41=read('Power-V41-final/V41-report.json')
  const v42=read('Power-V42-final/V42-report.json'),v44=read('Power-V44-checked/V44-report.json')
  for(const d of [v4,v41,v42,v44])assert.equal(d.sourceHash,e.sourceHash)
  audit(e,v4,v41)
  const lines=fs.readFileSync('p0-pads-80125da4/manual.ipc356','utf8').split(/\r?\n/).filter(l=>/^3(?:17|27)/.test(l))
  const ipc=contacts(e,lines),actual=describe(e.model,e.manual,ipc,e.proxy)
  assert.deepEqual(actual,v42.manual)
  const manual=actual.parts, baseline={...e,ipc,manual,start:v41.placements,targets:v41.targets}
  const start=v44.top.placements
  assert.deepEqual(review(baseline,start,policy(baseline,['R40'])),v44.top.after)
  assert.equal(v44.top.after.crossings,246)
  assert.ok(start.every(p=>p.side==='top'))
  const probes=manual.filter(p=>p.role==='test_point'&&p.side==='bottom').map(p=>p.ref)
  assert.equal(probes.length,68)
  const refs=['R2','R40','R41','C56']
  const pairs=actual.overlaps.filter(o=>refs.includes(o.bottom)).map(o=>[o.bottom,o.top])
  assert.deepEqual(pairs.map(p=>p.join('/')).sort(),['C56/D7','C56/U5','R2/C13','R40/DZ2','R41/DZ2','R41/DZ3'])
  return {...baseline,start,probes,refs,pairs}
}

/** Independently reconstruct tree changes and actual projected overlaps for each saved plan. */
export function inspectPlan(e,result){
  const {id,placements,metrics}=result
  assert.deepEqual(check(e,id,placements),metrics)
  const d=describe(e.model,placements,e.ipc,e.proxy)
  const t=e.proxy(placements,{large:true,trace:true,segments:true})
  assert.deepEqual([t.pads.length,t.edges,t.longNets.length,t.largePads.length],[363,283,80,78])
  assert.deepEqual([d.projected.crossings,d.projected.treeMm,d.edgeCounts.cross],[metrics.crossings,metrics.treeMm,metrics.cross])
  for(const o of d.overlaps)assert.ok(e.pairs.some(([a,b])=>a===o.bottom&&b===o.top))
  const large=largeNets(e,placements,t.largePads)
  const signature=h=>JSON.stringify([h.pins.slice(0,2).sort(),h.pins.slice(2).sort()].sort())
  const old=e.proxy(e.start,{trace:true}).hits.map(signature), now=t.hits.map(signature)
  const removed=old.filter(x=>!now.includes(x)),added=now.filter(x=>!old.includes(x))
  assert.equal(old.length-removed.length+added.length,metrics.crossings)
  const changes=placements.filter(p=>e.refs.includes(p.ref)&&result.changes.includes(p.ref))
  return {large,overlaps:d.overlaps,testCross:d.testCrossEdges,otherCross:d.edgeCounts.cross-d.testCrossEdges,
    faces:d.faces,changes,removed,added,crossEdges:d.edges.filter(x=>x.kind==='cross')}
}

if(import.meta.main){
  const out=process.argv[2]
  assert.ok(/^[\w-]+$/.test(out??'') && !fs.existsSync(out),'Use a new offline directory')
  const e=await loadExperiment(),results=[],time=performance.now()
  for(const id of ['A','B','C','D','E','T']){
    const r=run(e,id),diagnostics=inspectPlan(e,r)
    const baseline=results[0]??r
    assert.equal(regression(baseline.metrics,r.metrics),null)
    if(id!=='A')assert.equal(diagnostics.large[0].hpwlMm,baseline.diagnostics.large[0].hpwlMm)
    console.log(id,JSON.stringify({stats:r.stats,...r.metrics,test:diagnostics.testCross,overlap:diagnostics.overlaps,
      changes:diagnostics.changes.map(p=>[p.ref,p.x,p.y,p.angle]),added:diagnostics.added.length,removed:diagnostics.removed.length,large:diagnostics.large}))
    results.push({...r,diagnostics})
  }
  const report={scope:'Power-only hypothetical paired projections. T is a matched top control. No mechanical authorization, no via estimates or DRC.',
    sourceHash:e.sourceHash,refs:e.refs,pairs:e.pairs,probes:e.probes,elapsedMs:performance.now()-time,results}
  fs.mkdirSync(out)
  fs.writeFileSync(`${out}/V45-report.json`,JSON.stringify(report,null,2)+'\n',{flag:'wx'})
}
