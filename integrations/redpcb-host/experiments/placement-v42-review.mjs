/** Offline analysis of a frozen manual placement. No side selection or placement search. */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {loadTrial} from './placement-v4-review.mjs'
import {audit} from './placement-v41.mjs'
import {evaluate,padXY} from './placement-solver.mjs'
import {contactType,describe,sheet} from './placement-v42.mjs'

const out=process.argv[2]
assert.ok(/^[\w-]+$/.test(out??'') && !fs.existsSync(out),'Supply a new offline directory name')
const read=path=>fs.readFileSync(path,'utf8')
const trial=await loadTrial(), {model,manual,proxy}=trial
const v4=JSON.parse(read('Power-V4-preview/V4-report.json')), v41=JSON.parse(read('Power-V41-final/V41-report.json'))
assert.equal(v4.sourceHash,trial.sourceHash)
assert.equal(v41.sourceHash,trial.sourceHash)
const evidence=audit(trial,v4,v41)
for(const k of ['removed','added','sensitivity']) assert.deepEqual(evidence[k],v41[k])
const start=v41.placements, legacy=evaluate(model,start)
const topOnly=evaluate(model,start,{mode:'top_only',start,rules:new Map()})
assert.deepEqual(topOnly,legacy)
assert.deepEqual(topOnly.violations,[])
const origins=new Map(manual.map(p=>[p.ref,p]))
const rows=read('placed-check-8d41440e/placements.txt').split(/\r?\n/).filter(l=>/^\w+\s+\//.test(l))
for (const row of rows) {
  const [ref,,,,side,footprint]=row.split('/').map(v=>v.trim())
  assert.ok(['','m'].includes(side),ref)
  assert.equal(model.parts.get(ref).footprint,footprint,ref)
}
const records=read('p0-pads-80125da4/manual.ipc356').split(/\r?\n/).filter(l=>/^3(?:17|27)/.test(l))
assert.equal(records.length,trial.ipc.length)
const ipc=trial.ipc.map((pin,i)=>{
  const line=records[i]
  assert.equal(line.slice(20,26).trim(),pin.ref)
  assert.equal(line.slice(27,31).trim(),pin.pin)
  const mountType=contactType(line.slice(0,3),line.slice(38,41),origins.get(pin.ref).side)
  return {...pin,mountType}
})
const actual=describe(model,manual,ipc,proxy), candidate=describe(model,start,ipc,proxy)
assert.deepEqual([actual.faces.top.count,actual.faces.bottom.count,candidate.faces.bottom.count],[109,93,0])
assert.deepEqual([actual.projected.crossings,candidate.projected.crossings],[63,247])
assert.equal(candidate.projected.treeMm,v41.after.treeMm)
assert.equal(candidate.edgeCounts.cross,0)
const index=new Map(actual.parts.map(p=>[p.ref,p])), target=new Map(start.map(p=>[p.ref,p]))
const trace=proxy(start,{trace:true}), projected=new Map(trace.pads.map(p=>[`${p.ref}.${p.pin}`,p.point]))
let matched=0
for (const pin of ipc) {
  const p=index.get(pin.ref),[l,b,r,t]=p.box
  assert.ok(l>=0 && b>=0 && r*.22<=780 && t*.22<=650,p.ref)
  assert.ok(pin.x>=l-.1 && pin.x<=r+.1 && pin.y>=b-.1 && pin.y<=t+.1,p.ref)
  const x=pin.x-p.x,y=pin.y-p.y
  const [u,v]=[[x,y],[y,-x],[-x,-y],[-y,x]][p.angle/90]
  const pad={point:[p.side==='bottom'?-u:u,v]}
  const close=(a,b)=>assert.ok(Math.hypot(a[0]-b[0],a[1]-b[1])<1e-7,p.ref)
  close(padXY(pad,p),[pin.x,pin.y])
  const xy=projected.get(`${pin.ref}.${pin.pin}`)
  if (xy) {close(padXY(pad,target.get(pin.ref)),xy);matched++}
}
assert.equal(matched,363)
const report={sourceHash:trial.sourceHash,scope:'All 457 records for mount evidence, 363 pads in 80 nets for projected trees. Areas sum envelopes, not usable board space. No mechanical approval or routing inference.',
  compatibility:{topOnly,matched,history:v41.history},manual:actual,v41:candidate}
const svg=sheet(actual,ipc)
assert.doesNotMatch(svg,/undefined|NaN|Infinity/)
fs.mkdirSync(out)
fs.writeFileSync(`${out}/V42-report.json`,JSON.stringify(report,null,2)+'\n',{flag:'wx'})
fs.writeFileSync(`${out}/Manual-sides.svg`,svg,{flag:'wx'})
for (const a of [actual,candidate]) console.log(JSON.stringify({faces:Object.values(a.faces).map(({nonTestRefs,...rest})=>rest),
  projected:a.projected,counts:a.edgeCounts,mixed:a.mixedComponentNets,mixedSmt:a.mixedSmtNets,overlaps:a.overlaps.length,links:a.links.length,
  nets:a.nets.slice(0,6).map(n=>[n.net,n.crossEdges]),contacts:a.contacts}))
