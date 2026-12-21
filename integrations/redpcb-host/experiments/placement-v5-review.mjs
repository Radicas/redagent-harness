/** V5.0–5.1: reconstruct frozen module hypotheses without generating any new coordinates. */
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {loadExperiment,inspectPlan} from './placement-v45-review.mjs'
import {modulesFor,matrixFor,spatial} from './placement-v5.mjs'

const out=process.argv[2]
assert.ok(/^[\w-]+$/.test(out??'') && !fs.existsSync(out),'Use a fresh offline directory')
const e=await loadExperiment(), v45=JSON.parse(fs.readFileSync('Power-V45-checked/V45-report.json','utf8'))
assert.equal(v45.sourceHash,e.sourceHash)
const plans=v45.results.filter(r=>['A','T'].includes(r.id))
assert.deepEqual(plans.map(p=>p.id),['A','T'])
assert.deepEqual(plans[0].placements,e.start)
for(const p of plans)assert.deepEqual(inspectPlan(e,p),p.diagnostics)
const groups=[...e.model.parts.values()].map(p=>({...p.group,footprint:p.footprint}))
const data=modulesFor(groups,e.ipc),core=matrixFor(data,false),extended=matrixFor(data,true)
assert.deepEqual([data.records.length,data.modules.length,data.nc,data.networks.length],[202,13,15,82])
assert.deepEqual(core,matrixFor(modulesFor(groups.toReversed(),e.ipc.toReversed()),false))
const layouts={}
for(const [name,ps,expected] of [['manual',e.manual,63],['V2',e.v2.best.placements,270],['A',e.start,246],['T',plans[1].placements,246]]){
  const trace=e.proxy(ps,{trace:true,segments:true,large:true})
  assert.deepEqual([trace.crossings,trace.edges,trace.pads.length,trace.largePads.length],[expected,283,363,78])
  const result=spatial(data,ps,trace)
  const lengths=trace.longNets.map(n=>({net:n.net,mm:n.treeMil*.0254}))
  layouts[name]={...result,lengths}
}
const comparisons=core.pairs.map(({a,b,local,bridges},i)=>{
  const values=Object.fromEntries(Object.entries(layouts).map(([name,l])=>{
    const pair=l.pairs[i]
    assert.deepEqual([pair.a,pair.b],[a,b])
    const directMm=pair.direct.reduce((s,n)=>s+n.mm,0),bridgeMm=pair.via.reduce((s,n)=>s+n.mm,0)
    return [name,{originMm:pair.originMm,directMm,bridgeMm}]
  }))
  return {a,b,local,bridges,values}
}).filter(p=>p.local.length||p.bridges.length)
const changes=layouts.manual.lengths.map(({net,mm})=>{
  const t=layouts.T.lengths.find(n=>n.net===net).mm
  const n=core.nets.find(row=>row.net===net)
  return {...n,manualMm:mm,tMm:t,extraMm:t-mm}
}).sort((a,b)=>b.extraMm-a.extraMm)
assert.ok(Math.abs(changes.reduce((s,c)=>s+c.extraMm,0)-(layouts.T.treeMm-layouts.manual.treeMm))<1e-6)
const report={sourceHash:e.sourceHash,scope:'Frozen anchor hypotheses only. A = V4.4 top, T = V4.5 matched top. Projected distances in mm, not copper, DRC, or movement authority.',
  data,core,extended,layouts,comparisons,changes}
const csv=['scope,anchor,'+core.ids.join(',')]
for(const [scope,m] of [['core',core],['extended',extended]])for(const [i,id] of m.ids.entries())csv.push([scope,id,...m.matrix[i]].join(','))
fs.mkdirSync(out)
fs.writeFileSync(`${out}/V5-report.json`,JSON.stringify(report,null,2)+'\n',{flag:'wx'})
fs.writeFileSync(`${out}/V5-matrix.csv`,csv.join('\n')+'\n',{flag:'wx'})
console.table(comparisons.map(p=>({a:p.a,b:p.b,nets:p.local.length,bridges:p.bridges.map(b=>b.ref).join(','),manual:p.values.manual.directMm,T:p.values.T.directMm,viaManual:p.values.manual.bridgeMm,viaT:p.values.T.bridgeMm})))
console.log(layouts.manual.edgeClasses,layouts.T.edgeClasses,layouts.T.outside)
console.table(changes.slice(0,10).map(n=>({net:n.net,extra:n.extraMm,category:n.category})))
