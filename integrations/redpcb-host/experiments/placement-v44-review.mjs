/** Power V4.3 space diagnostics and V4.4 matched single-flip experiments. Run from .tmp. */
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {loadTrial} from './placement-v4-review.mjs'
import {audit} from './placement-v41.mjs'
import {describe} from './placement-v42.mjs'
import {pose} from './placement-solver.mjs'
import {atlas,scenario,policy,search,review,contacts} from './placement-v44.mjs'

const out=process.argv[2]
assert.ok(/^[\w-]+$/.test(out??'') && !fs.existsSync(out),'Use a fresh offline directory')
const read=path=>JSON.parse(fs.readFileSync(path,'utf8'))
const trial=await loadTrial(), v4=read('Power-V4-preview/V4-report.json'), v41=read('Power-V41-final/V41-report.json')
const v42=read('Power-V42-final/V42-report.json')
for(const r of [v4,v41,v42])assert.equal(r.sourceHash,trial.sourceHash)
audit(trial,v4,v41)
const records=fs.readFileSync('p0-pads-80125da4/manual.ipc356','utf8').split(/\r?\n/).filter(l=>/^3(?:17|27)/.test(l))
const ipc=contacts(trial,records)
const {model,proxy}=trial, start=v41.placements, manual=v42.manual.parts
assert.deepEqual(describe(model,trial.manual,ipc,proxy),v42.manual)
assert.deepEqual(describe(model,start,ipc,proxy),v42.v41)
const e={model,start,manual,ipc,proxy,targets:v41.targets}
const bottom=manual.filter(p=>p.side==='bottom')
const rc=bottom.filter(p=>['resistor','capacitor'].includes(p.role)).map(p=>p.ref).sort()
const probes=bottom.filter(p=>p.role==='test_point').map(p=>p.ref).sort()
assert.deepEqual([rc.length,probes.length],[18,68])
const maps=atlas(e,[...rc,probes[0]])
const passive=rc.map(ref=>scenario(e,ref)), tests=probes.map(ref=>scenario(e,ref))
const refs=passive.filter(p=>p.eligible).map(p=>p.ref)
assert.deepEqual(refs,['R2','R40','R41'])
const begin=performance.now(), r=search(e,refs),elapsedMs=performance.now()-begin
for(const k of ['crossings','treeMm','aligned','peak','p95','centers','windows','maxCell','maxWindow'])assert.deepEqual(r.before[k],v41.after[k],k)
for(const face of ['top','bottom']){
  const solution=r[face]
  if(!solution)continue
  const {ref,placements,after}=solution
  assert.deepEqual(review(e,placements,policy(e,[ref])),after)
  const q=placements.find(p=>p.ref===ref)
  assert.equal(q.side,face)
  assert.deepEqual(q,pose(model.parts.get(ref),q.x,q.y,q.angle,face))
  const d=describe(model,placements,ipc,proxy)
  assert.deepEqual([d.nets.length,d.edges.length,d.projected.crossings,d.edgeCounts.cross],[80,283,after.crossings,after.cross])
  assert.equal(d.overlaps.length,0)
  solution.crossEdges=d.edges.filter(t=>t.kind==='cross')
  solution.changedNets=d.nets.map(n=>{
    const length=data=>data.edges.filter(t=>t.net===n.net).reduce((s,t)=>s+t.mm,0)
    return {net:n.net,deltaMm:length(d)-length(v42.v41)}
  }).filter(n=>Math.abs(n.deltaMm)>1e-8)
}
const summary={sourceHash:trial.sourceHash,elapsedMs,refs,...r,
  scope:'V4.1 frame and copper exclusion. No opposing overlap. One resistor at most. Cross edges are unpriced demand, not vias. No routing or DRC.'}
const spaceReport={maps,passive,tests,scope:'Individual fixed-origin hypothetical flips only. No batch inference. Partial networks are not scored in full. Maps use mils.'}
fs.mkdirSync(out)
for(const [file,data] of [['V43-space',spaceReport],['V44-report',summary]])fs.writeFileSync(`${out}/${file}.json`,JSON.stringify(data,null,2)+'\n',{flag:'wx'})
console.log({elapsedMs,refs,before:r.before})
for(const side of ['top','bottom'])console.log(side,r[side]?.ref,r[side]?.after,r[side]?.changedNets,r[side]?.crossEdges)
for(const row of r.perRef)console.log(row.ref,row.top.sampled,row.top.legalCount,row.bottom.legalCount,row.top.best?.after.crossings,row.bottom.best?.after.crossings,row.bottom.reasons)
for(const list of [passive,tests])console.log({total:list.length,covered:list.filter(p=>p.covered).length,legal:list.filter(p=>p.after).length,better:list.filter(p=>p.covered&&p.after?.crossings<r.before.crossings).map(p=>p.ref)})
