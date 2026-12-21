/** Offline Power channel study. Rejected alternatives are diagnostics, never promoted to the baseline. */
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {loadExperiment,inspectPlan} from './placement-v45-review.mjs'
import {modulesFor,spatial} from './placement-v5.mjs'
import {assess,choose,failures,regions,translate,validate} from './placement-v53.mjs'

const read=path=>JSON.parse(fs.readFileSync(path,'utf8'))
const sum=arr=>arr.reduce((s,n)=>s+n,0)
const tally=arr=>Object.fromEntries([...Map.groupBy(arr,k=>k)].map(([k,v])=>[k,v.length]).sort((a,b)=>b[1]-a[1]))

/** Confirm the two matching families and both numbered bridge links before granting a trial. */
export async function loadChannels(){
  const e=await loadExperiment(),v45=read('Power-V45-checked/V45-report.json'),v5=read('Power-V5/V5-report.json')
  const t=v45.results.find(p=>p.id==='T')
  for(const v of [v45,v5])assert.equal(v.sourceHash,e.sourceHash)
  assert.deepEqual(inspectPlan(e,t),t.diagnostics)
  const data=modulesFor([...e.model.parts.values()].map(p=>({...p.group,footprint:p.footprint})),e.ipc)
  assert.deepEqual(JSON.parse(JSON.stringify(data)),v5.data)
  const start=t.placements, trace=e.proxy(start,{trace:true,segments:true})
  const layout=spatial(data,start,trace),{lengths,...expected}=v5.layouts.T
  assert.deepEqual(layout,expected)
  const links=['U3','U4'].map((id,i)=>{
    const m=data.modules.find(p=>p.id===id),ref=['R7','R8'][i],cap=['C31','C32'][i]
    assert.equal(m.family,1);assert.deepEqual(m.core,[id,cap])
    const g=e.model.parts.get(ref).group, via=layout.pairs.find(p=>p.a==='J1'&&p.b===id).via
    assert.equal(g.relation,'shared');assert.equal(g.hint,id);assert.equal(g.localRC.peer,cap)
    assert.equal(via.length,1);assert.equal(via[0].ref,ref);assert.equal(g.localRC.net,via[0].legs[1].net)
    assert.deepEqual(via[0].legs.map(p=>p.net),i?['CHECK_SIG','N16415047']:['PULSE_SIG','N418004'])
    return {...via[0],core:m.core}
  })
  for(const ref of [...links.flatMap(p=>p.core),...links.map(p=>p.ref)]){
    assert.equal(e.manual.find(p=>p.ref===ref).mountType,'smt',ref)
    assert.equal(e.model.parts.get(ref).locked,false,ref)
  }
  return {...e,start,links,data,reference:t.metrics}
}

function experiment(e,base,refs){
  const group={...e,refs}, map=regions(group), legal=[]
  for(const row of map.filter(p=>p.legal)){
    const ps=translate(group,row.dx,row.dy)
    validate(group,ps)
    const m=assess(group,ps)
    legal.push({dx:row.dx,dy:row.dy,metrics:m,reasons:failures(base,m)})
  }
  const best=choose(base,legal.map(p=>p.metrics)),accepted=legal.find(p=>p.metrics===best)??null
  const local=legal.toSorted((a,b)=>sum(a.metrics.channels)-sum(b.metrics.channels))[0]??null
  const shortest=legal.toSorted((a,b)=>a.metrics.treeMm-b.metrics.treeMm)[0]??null
  const placements=accepted?translate(group,accepted.dx,accepted.dy):structuredClone(e.start)
  if(accepted)validate(group,placements)
  else assert.deepEqual(placements,e.start)
  assert.deepEqual(assess(group,placements),best)
  for(const row of new Set([accepted,local,shortest]))if(row){
    const ps=translate(group,row.dx,row.dy)
    const independent=spatial(e.data,ps,e.proxy(ps,{trace:true,segments:true}))
    const channels=independent.pairs.filter(p=>p.a==='J1'&&['U3','U4'].includes(p.b)).map(p=>p.via[0].mm)
    assert.deepEqual(channels,row.metrics.channels)
    assert.equal(independent.crossings,row.metrics.crossings)
    assert.equal(independent.treeMm,row.metrics.treeMm)
  }
  return {refs,map,legal,accepted,placements,local,shortest,blockers:tally(map.flatMap(p=>p.blockers)),
    rejections:tally(legal.flatMap(p=>p.reasons)),passing:legal.filter(p=>!p.reasons.length).length}
}

if(import.meta.main){
  const out=process.argv[2]
  assert.ok(/^[\w-]+$/.test(out??'')&&!fs.existsSync(out),'Use a new offline directory')
  const e=await loadChannels(), before=assess(e,e.start)
  for(const k of ['crossings','treeMm','maxCell','maxWindow','aligned','peak','p95','windows','centers'])assert.deepEqual(before[k],e.reference[k])
  assert.deepEqual(before.channels,e.links.map(l=>l.mm))
  const core=e.links.flatMap(l=>l.core), start=performance.now()
  const groups=[core,[...core,'R7','R8']].map(refs=>experiment(e,before,refs))
  const elapsedMs=performance.now()-start
  const networkNames=['N424628','24V_IN','24V_OUT','+15V','-15V','GND_IN','GND_OUT','+5V_D']
  const diagnostics=[['manual',e.manual],['T',e.start]].map(([name,ps])=>{
    const trace=e.proxy(ps,{trace:true,segments:true})
    return {name,nets:networkNames.map(net=>({net,mm:trace.longNets.find(n=>n.net===net).treeMil*.0254,
      edges:trace.segments.filter(s=>s.net===net).map(({a,b})=>({from:`${a.ref}.${a.pin}`,to:`${b.ref}.${b.pin}`,mm:Math.hypot(a.point[0]-b.point[0],a.point[1]-b.point[1])*.0254}))}))}
  })
  const report={sourceHash:e.sourceHash,scope:'V4.5 T start. Rigid 80 mil grid. Only accepted coordinates may be considered for further offline trials; no routing, DRC or PCB changes.',before,groups,diagnostics,elapsedMs}
  fs.mkdirSync(out)
  fs.writeFileSync(`${out}/V53-report.json`,JSON.stringify(report,null,2)+'\n',{flag:'wx'})
  const brief=p=>p&&({...p.metrics,lengths:undefined,dx:p.dx,dy:p.dy,reasons:p.reasons})
  console.log({elapsedMs,before:{...before,lengths:undefined}})
  for(const g of groups)console.log({refs:g.refs,legal:g.legal.length,passing:g.passing,rejections:g.rejections,local:brief(g.local),shortest:brief(g.shortest),accepted:brief(g.accepted)})
  console.log(JSON.stringify(diagnostics.map(d=>d.nets[0])))
}
