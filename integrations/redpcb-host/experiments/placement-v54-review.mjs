/** Power V5.4 offline experiment: independent runs, no saved coordinates reused as search inputs. */
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {loadChannels} from './placement-v53-review.mjs'
import {spatial} from './placement-v5.mjs'
import {gridFor} from './placement-p3.mjs'
import {chains,solve,replay} from './placement-v54.mjs'

/** Verify that the failed V5.3 trials retained exactly the V4.5 T baseline. */
export async function loadBase(){
  const e=await loadChannels(), prior=JSON.parse(fs.readFileSync('Power-V53/V53-report.json','utf8'))
  assert.equal(e.sourceHash,prior.sourceHash)
  assert.equal(prior.groups.length,2)
  for(const g of prior.groups){assert.equal(g.accepted,null);assert.deepEqual(g.placements,e.start)}
  return {...e,before:prior.before}
}

/** Recompute projection changes, fixed-window sensitivity and pin-pair differences. */
export function audit(e,r){
  const {paired,...base}=r.before
  assert.equal(paired.length,4)
  assert.deepEqual(base,e.before)
  const ps=replay(e,r), initial=e.proxy(e.start,{trace:true,segments:true}), trace=e.proxy(ps,{trace:true,segments:true})
  const s=spatial(e.data,ps,trace)
  assert.deepEqual(s.pairs.filter(p=>p.a==='J1' && ['U3','U4'].includes(p.b)).map(p=>p.via[0].mm),r.after.channels)
  assert.equal(s.treeMm,r.after.treeMm);assert.equal(s.crossings,r.after.crossings)
  const signature=h=>JSON.stringify([h.pins.slice(0,2).sort(),h.pins.slice(2).sort()].sort())
  function difference(a,b){
    const keys=new Set(b.hits.map(signature))
    return a.hits.filter(h=>!keys.has(signature(h)))
  }
  const removed=difference(initial,trace),added=difference(trace,initial)
  assert.equal(initial.crossings-removed.length+added.length,trace.crossings)
  const networks=trace.longNets.map(n=>({net:n.net,before:e.before.lengths[n.net],after:n.treeMil*.0254}))
  assert.equal(networks.length,80)
  assert.ok(networks.every(n=>n.after<=n.before+1e-8))
  const changes=ps.flatMap((p,i)=>{
    const from=e.start[i]
    return p.x===from.x && p.y===from.y && p.angle===from.angle?[]:[{ref:p.ref,from,to:p,mm:Math.hypot(p.x-from.x,p.y-from.y)*.0254}]
  })
  const sensitivity=[1.25,2.5,5].map(step=>{
    const g=gridFor(trace,125,90,step)
    return {step,peak:g.peak,p95:g.p95,maxCell:g.hotspots[0].crossings}
  })
  const selected=chains(e)
  const edges=trace.segments.filter(p=>Object.hasOwn(selected,p.net)).map(({net,a,b})=>({net,a,b}))
  return {changes,networks:networks.filter(n=>Math.abs(n.before-n.after)>1e-8),removed,added,sensitivity,edges}
}

if(import.meta.main){
  const out=process.argv[2]
  assert.ok(/^[\w-]+$/.test(out??'') && !fs.existsSync(out),'Use a new offline directory')
  const e=await loadBase(), start=performance.now(), results=[]
  e.chainMap=chains(e)
  for(const mode of ['elastic','probe','joint']){
    const r=solve(e,mode),diagnostics=audit(e,r)
    results.push({...r,diagnostics})
    const {lengths,...summary}=r.after
    console.log(JSON.stringify({mode,...summary,stats:r.stats,steps:r.moves.map(s=>s.changes.map(p=>p.ref)),
      moved:diagnostics.changes.map(c=>[c.ref,c.mm]),nets:diagnostics.networks,removed:diagnostics.removed.length,added:diagnostics.added.length,sensitivity:diagnostics.sensitivity}))
  }
  const report={sourceHash:e.sourceHash,scope:'Frozen Power T experiment. Probe moves hypothetical only, no fixture approval, routing or DRC.',
    chains:e.chainMap,elapsedMs:performance.now()-start,results}
  fs.mkdirSync(out)
  fs.writeFileSync(`${out}/V54-report.json`,JSON.stringify(report,null,2)+'\n',{flag:'wx'})
}
