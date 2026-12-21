/** Audit frozen V5.5 trials and isolate the effect of reassignment without a second global search. */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {loadGlobal,checkResult} from './placement-v55-review.mjs'
import {gate,matchProbes,eligible} from './placement-v55.mjs'
import {measureTrial} from './placement-v54.mjs'
import {measure} from './placement-v2.mjs'
import {layoutPreview} from './placement-preview.mjs'
import {gridFor,render} from './placement-p3.mjs'

const out=process.argv[2]
assert.ok(/^[\w-]+$/.test(out??''))
const e=await loadGlobal(),report=JSON.parse(fs.readFileSync(`${out}/V55-report.json`,'utf8'))
assert.equal(report.sourceHash,e.sourceHash)
assert.deepEqual(report.seed.refs,eligible(e))
assert.deepEqual(report.references.fixed,e.metrics)
assert.deepEqual(report.references.joint,e.joint)
assert.deepEqual(report.results.map(r=>r.mode),['fixed','matched'])
const [fixed,matched]=report.results
for(const r of report.results)checkResult(e,report.seed.placements,r)
const ps=matchProbes(e,e.start), control=measureTrial(e,ps)
const changed=ps.flatMap((p,i)=>p.x!==e.start[i].x||p.y!==e.start[i].y?[p.ref]:[])
const ablation={scope:'Probe reassignment only on V5.4 elastic; no passive refinement or global reconstruction.',
  sourceHash:e.sourceHash,changed,placements:ps,metrics:control,vsFixed:gate(e.metrics,control),vsJoint:gate(e.joint,control)}
const fmt=n=>n.toFixed(2),ink='#17354a',teal='#096e68',rust='#ad4327'
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const text=(x,y,s,size=18,c=ink,w=400)=>`<text x="${x}" y="${y}" font-size="${size}" fill="${c}" font-weight="${w}">${esc(s)}</text>`
const box=(x,y,w,h,c,r=0)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${c}"/>`
const files=new Map()
for(const r of report.results){
  const placements=r.refinement.placements,metrics=measure(e.model,placements)
  assert.deepEqual(metrics.violations,[])
  const label=r.mode==='fixed'?'固定测试点':'重配测试点'
  const status=r.accepted?'离线候选':'未通过验收'
  const preview=layoutPreview({...e.v2,baselineMetrics:measure(e.model,e.start),best:{...e.v2.best,placements,metrics}},e.model.parts)
    .replace('STUDY     02','STUDY     05.5').replace('自动布局候选',`V5.5 ${label} · ${status}`)
    .replace('V1 → V2','V5.4 固定 → 试验').replace(/估算线长 [^<]+/,`IPC 交叉 ${e.metrics.crossings} → ${r.after.crossings}　　MST ${fmt(e.metrics.treeMm)} → ${fmt(r.after.treeMm)} mm`)
    .replace('尚未写板或执行 DRC。','仅诊断，不写板，非 DRC。')
  files.set(`V55-${r.mode}.svg`,preview)
}
const grids=[e.jointStart,ps,matched.refinement.placements].map((poses,i)=>{
  const trace=e.proxy(poses,{trace:true}),grid=gridFor(trace,125,90,2.5)
  return {name:['V5.4 联合','仅重配','V5.5 重配'][i],bottom:0,grid,treeMm:trace.treeMil*.0254,crossings:trace.crossings}
})
files.set('V55-heat.svg',render(grids))
const cols=[65,374,518,730,888,1044,1192,1330]
const titles=['方案','交叉','MST (mm)','峰值','P95','最大单格','最大九格','结论']
const rows=[['人工板 · 双面投影',report.references.manual,'参考'],['V2',report.references.v2,'参考'],['V5.4 · 固定测试点',e.metrics,'保留'],['V5.4 · 联合',e.joint,'保留'],
  ['仅重配测试点',control,'对照'],['V5.5 · 固定测试点',fixed.after,fixed.accepted?'候选':'未通过'],['V5.5 · 重配测试点',matched.after,matched.accepted?'候选':'未通过']]
const table=titles.map((s,i)=>text(cols[i],158,s,17,'#486678',700)).join('')+rows.map(([label,m,status],i)=>{
  const y=209+i*55
  return box(40,y-32,1520,51,status==='保留'?'#daf0eb':'white',5)+[label,m.crossings,fmt(m.treeMm),m.peak.toFixed(3),m.p95.toFixed(3),m.maxCell,m.maxWindow??'—',status].map((v,k)=>text(cols[k],y,v,19,k===7&&status==='未通过'?rust:ink,k===0||k===7?700:400)).join('')
}).join('')
const delta=Object.keys(e.joint.lengths).map(net=>({net,d:matched.after.lengths[net]-e.joint.lengths[net]})).sort((a,b)=>b.d-a.d)
const lists=[delta.toReversed(),delta].map((values,i)=>{
  const x=40+i*770,c=i?rust:teal
  return box(x,605,750,275,'white',12)+text(x+24,648,i?'增长最多的网络':'缩短最多的网络',21,c,700)+values.slice(0,5).map(({net,d},j)=>{
    const y=696+j*39
    return text(x+24,y,net,17)+box(x+248,y-14,Math.abs(d)*6,15,c,3)+text(x+605,y,`${d>0?'+':''}${fmt(d)} mm`,17,c,700)
  }).join('')
}).join('')
files.set('V55-compare.svg',`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 990" font-family="Arial,Microsoft YaHei,sans-serif">
  ${box(0,0,1600,990,'#edf3f7')}${text(42,54,'V5.5　全局重布局与测试点重配对照',32,ink,700)}
  ${text(42,96,'同一 IPC 投影代理 · 80 网 / 283 条树边 · 2.5 mm 网格 · 峰值和 P95 单位 mm/mm²。下方比较 V5.5 重配与 V5.4 联合。')}
  ${table}${lists}${text(42,924,`单独重配改变 ${changed.length} 个测试点位号的位置。V5.5 重配与联合基准相比，${matched.vsJoint.longer.length} 个网络树长增加。`,18)}
  ${text(42,962,'不改变实体 PCB。测试位置不等于治具接线许可，代理交叉和树长不是布线或 DRC 结果。',17,'#486678')}</svg>\n`)
files.set('V55-probe-control.json',JSON.stringify(ablation,null,2)+'\n')
for(const [name,data] of files){
  assert.doesNotMatch(data,/NaN|undefined|Infinity/)
  fs.writeFileSync(`${out}/${name}`,data,{flag:'wx'})
}
console.log({changed:changed.length,control:ablation.vsFixed.worse,delta:delta.slice(0,5),peakXY:grids.map(g=>g.grid.peakXY)})
