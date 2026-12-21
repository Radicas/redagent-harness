/** One bounded Power reconstruction, with matched probe-site controls and V5.4 verification. */
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {loadBase,audit} from './placement-v54-review.mjs'
import {measureTrial,solve,replay} from './placement-v54.mjs'
import {plan,matchProbes,verify,gate} from './placement-v55.mjs'
import {spatial} from './placement-v5.mjs'
import {gridFor} from './placement-p3.mjs'
import {measure} from './placement-v2.mjs'

/** Use the fixed-probe V5.4 baseline for physical site control, not the hypothetical joint moves. */
export async function loadGlobal(){
  const e=await loadBase(),v54=JSON.parse(fs.readFileSync('Power-V54-final/V54-report.json','utf8'))
  assert.equal(v54.sourceHash,e.sourceHash)
  const [elastic,,joint]=v54.results
  assert.equal(elastic.mode,'elastic');assert.equal(joint.mode,'joint')
  for(const r of [elastic,joint])assert.deepEqual(audit(e,r),r.diagnostics)
  const start=elastic.placements, trial={...e,start}
  const metrics=measureTrial(trial,start)
  assert.deepEqual(metrics,{...elastic.after,travelMm:0})
  return {...trial,metrics,joint:joint.after,jointStart:joint.placements}
}

function compare(e,ps){
  const trace=e.proxy(ps,{trace:true,segments:true}),s=spatial(e.data,ps,trace),g=gridFor(trace,125,90,2.5)
  assert.deepEqual([trace.pads.length,trace.edges,trace.longNets.length],[363,283,80])
  return {crossings:s.crossings,treeMm:s.treeMm,peak:g.peak,p95:g.p95,maxCell:g.hotspots[0].crossings,
    channels:s.pairs.filter(p=>p.a==='J1'&&['U3','U4'].includes(p.b)).map(p=>p.via[0].mm),edgeClasses:s.edgeClasses}
}

/** Recheck every saved stage and reproduce the test-point assignment from the same global seed. */
export function checkResult(e,seed,r){
  const swap=r.mode==='matched'
  assert.ok(swap||r.mode==='fixed')
  verify(e,seed,false)
  const ps=swap?matchProbes(e,seed):seed
  assert.deepEqual(ps,r.initial)
  verify(e,ps,swap)
  const refined=replay({...e,start:ps},r.refinement)
  verify(e,refined,swap,true)
  const after=measureTrial(e,refined), independent=compare(e,refined)
  assert.deepEqual(after,r.after)
  for(const k of ['crossings','treeMm','peak','p95','maxCell','channels'])assert.deepEqual(independent[k],after[k])
  assert.deepEqual(gate(e.metrics,after),r.vsFixed)
  assert.deepEqual(gate(e.joint,after),r.vsJoint)
  assert.equal(r.accepted,r.vsFixed.accepted && (!swap||r.vsJoint.accepted))
  const baseline=swap?e.joint:e.metrics
  assert.deepEqual(r.retained,r.accepted?refined:swap?e.jointStart:e.start)
  return {baseline,independent}
}

if(import.meta.main){
  const out=process.argv[2]
  assert.ok(/^[\w-]+$/.test(out??'') && !fs.existsSync(out),'Use a fresh directory in .tmp')
  const e=await loadGlobal()
  const begin=performance.now(),seed=plan(e),results=[]
  assert.equal(seed.refs.length,93)
  const references={manual:compare(e,e.manual),v2:compare(e,e.v2.best.placements),fixed:e.metrics,joint:e.joint}
  for(const mode of ['fixed','matched']){
    const swap=mode==='matched', initial=swap?matchProbes(e,seed.placements):seed.placements
    const refinement=solve({...e,start:initial},'elastic'),ps=refinement.placements
    const after=measureTrial(e,ps),vsFixed=gate(e.metrics,after),vsJoint=gate(e.joint,after)
    const accepted=vsFixed.accepted && (!swap||vsJoint.accepted)
    const moved=ps.filter((p,i)=>p.x!==e.start[i].x||p.y!==e.start[i].y||p.angle!==e.start[i].angle).map(p=>p.ref)
    const deltas=Object.keys(after.lengths).map(net=>({net,mm:after.lengths[net]-e.metrics.lengths[net]})).sort((a,b)=>b.mm-a.mm)
    const r={mode,initial,refinement,after,vsFixed,vsJoint,accepted,moved,deltas,retained:accepted?ps:swap?e.jointStart:e.start}
    const {independent}=checkResult(e,seed.placements,r)
    r.edgeClasses=independent.edgeClasses
    r.repeat=measure(e.model,ps).repeatMatched
    results.push(r)
    const {lengths,...stats}=after
    console.log(JSON.stringify({mode,initial:[refinement.before.crossings,refinement.before.treeMm],steps:refinement.moves.length,...stats,
      moved:moved.length,probes:moved.filter(n=>n.startsWith('TP')).length,vsFixed,vsJoint:vsJoint.accepted,accepted,worst:deltas.slice(0,4),best:deltas.slice(-4)}))
  }
  const elapsedMs=performance.now()-begin
  const report={sourceHash:e.sourceHash,scope:'Power only. One global seed; top side, fixed mechanical and interface constraints. Rejected candidates are diagnostics only.',elapsedMs,references,seed,results}
  fs.mkdirSync(out)
  fs.writeFileSync(`${out}/V55-report.json`,JSON.stringify(report,null,2)+'\n',{flag:'wx'})
  console.log({elapsedMs,...seed.stats})
}
