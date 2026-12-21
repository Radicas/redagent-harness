/** Recheck the saved profiles before drawing Power test-site and module comparisons. */
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {inputs,diagnose} from './placement-v56-review.mjs'
import {attribute} from './placement-v56.mjs'
import {measureTrial} from './placement-v54.mjs'
import {layoutPreview} from './placement-preview.mjs'
import {measure} from './placement-v2.mjs'
import {gridFor,render} from './placement-p3.mjs'

const out=process.argv[2]
assert.ok(/^[\w-]+$/.test(out??''))
const report=JSON.parse(fs.readFileSync(`${out}/V56-report.json`,'utf8'))
const {e,source,comparison}=await inputs()
assert.equal(report.sourceHash,e.sourceHash)
assert.deepEqual(report.comparison,comparison)
for(const g of report.trials){
  const trial={...e,start:g.origin==='fixed'?e.start:e.jointStart}
  trial.metrics=measureTrial(trial,trial.start)
  assert.deepEqual(attribute(trial,source),g.modules)
  for(const r of g.results)assert.deepEqual(diagnose(trial,source,g.modules,r),r.diagnostics)
}
const group=report.trials.find(g=>g.origin==='joint'), pick=name=>group.results.find(r=>r.profile===name)
const best=pick('robust'),ps=best.placements, m=best.after
assert.ok(best.diagnostics.vsJoint.accepted && best.steps.every(s=>s.type==='swap'))
const ink='#17354a',teal='#096d67',rust='#ae4622',muted='#48667c'
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const text=(x,y,s,size=18,c=ink,w=400)=>`<text x="${x}" y="${y}" font-size="${size}" fill="${c}" font-weight="${w}">${esc(s)}</text>`
const box=(x,y,w,h,c,r=0)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${c}"/>`
const fmt=x=>x.toFixed(2)
function save(name,svg){
  assert.doesNotMatch(svg,/undefined|NaN|Infinity/)
  fs.writeFileSync(`${out}/${name}.svg`,svg,{flag:'wx'})
}
const preview=layoutPreview({...e.v2,baselineMetrics:measure(e.model,e.jointStart),best:{...e.v2.best,placements:ps,metrics:measure(e.model,ps)}},e.model.parts)
  .replace('STUDY     02','STUDY     05.6').replace('自动布局候选','V5.6 多尺度候选').replace('V1 → V2','V5.4 联合 → V5.6')
  .replace(/估算线长 [^<]+/,`交叉 ${best.base.crossings} → ${m.crossings}　　MST ${fmt(best.base.treeMm)} → ${fmt(m.treeMm)} mm`)
  .replace('尚未写板或执行 DRC。','测试点位号有调整，未验证治具；非 DRC。')
save('V56-preview',preview)
const panel=[e.jointStart,source,ps].map((rows,i)=>{
  const t=e.proxy(rows,{trace:true})
  return {name:['V5.4 联合','V5.5 重配','V5.6 严格'][i],bottom:0,crossings:t.crossings,treeMm:t.treeMil*.0254,grid:gridFor(t,125,90,2.5)}
})
save('V56-heat',render(panel))
const rows=[['V5.4 联合',best.base,'起点'],['V5.5 全局重配',comparison.global,'未通过'],['V5.5 仅重配',comparison.control,'未通过'],['V5.6 均衡',pick('balanced').after,'粗网格退步'],['V5.6 多尺度',m,'离线候选']]
const cols=[64,356,500,730,910,1075,1240,1370]
const table=['方案','交叉','MST (mm)','峰值','P95','最大单格','对齐','状态'].map((s,i)=>text(cols[i],154,s,17,muted,700)).join('')+
  rows.map(([name,v,label],i)=>{
    const y=207+i*57
    return box(40,y-34,1520,53,i===4?'#d4eee8':'white',6)+[name,v.crossings,fmt(v.treeMm),v.peak.toFixed(3),v.p95.toFixed(4),v.maxCell,v.aligned,label].map((s,k)=>text(cols[k],y,s,20,k===7&&i!==0&&i!==4?rust:ink,600)).join('')
  }).join('')
const scale=.15,h=e.model.frame[3]*scale
const blocks=ps.map(p=>{
  const [x,y,u,t]=p.box
  return `<g><title>${esc(p.ref)}</title>${box(x*scale,h-t*scale,(u-x)*scale,(t-y)*scale,'#c5d3dc',1)}</g>`
}).join('')
const swaps=best.steps.map((s,i)=>{
  const a=best.diagnostics.changed.find(p=>p.ref===s.refs[0]),color=i===0?rust:teal
  const x=a.from.x*scale,y=h-a.from.y*scale,u=a.to.x*scale,v=h-a.to.y*scale
  return `<g><title>${esc(s.refs.join(' ↔ '))}</title><line x1="${x}" y1="${y}" x2="${u}" y2="${v}" stroke="${color}" stroke-width="3"/>
    <circle cx="${x}" cy="${y}" r="5" fill="${color}"/><circle cx="${u}" cy="${v}" r="5" fill="${color}"/>${text(x+7,y-8,i+1,15,color,700)}</g>`
}).join('')
const list=best.steps.map((s,i)=>{
  const y=635+68*i,a=best.diagnostics.changed.find(p=>p.ref===s.refs[0])
  return text(859,y,`${i+1}　${s.refs.join(' ↔ ')}`,19,i===0?rust:teal,700)+text(1119,y,fmt(a.mm))+text(1270,y,s.metrics.crossings)+text(1390,y,fmt(s.metrics.treeMm))
}).join('')
save('V56-compare',`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1120" font-family="Arial,Microsoft YaHei,sans-serif">
  ${box(0,0,1600,1120,'#edf3f7')}${text(42,54,'V5.6　全板指标与测试点位置交换',32,ink,700)}
  ${text(42,94,'各方案均使用 80 网、283 条 IPC 树边。表内按 2.5 mm 网格评价；多尺度方案另保护 1.25 和 5 mm 网格。',18,muted)}${table}
  <g transform="translate(42 498)">${box(0,0,738,h,'white')}${blocks}${swaps}</g>
  ${box(820,498,740,532,'white',12)}${text(859,548,'多尺度候选 · 逐步复核',23,ink,700)}
  ${text(859,588,'交换位号',16,muted)}${text(1119,588,'每件位移 mm',16,muted)}${text(1270,588,'交叉',16,muted)}${text(1390,588,'树长 mm',16,muted)}${list}
  ${text(859,917,`净减少 ${best.diagnostics.removed.length-best.diagnostics.added.length} 次交叉：消失 ${best.diagnostics.removed.length} 组，新增 ${best.diagnostics.added.length} 组。`,19,teal,700)}
  ${text(859,972,'原位置集合不变，测试点位号与位置的对应关系改变。',18,muted)}
  ${text(42,1082,'图中连线表示位置交换，不是走线。实际治具映射、测试接触和 DRC 未验证。',18,rust)}</svg>\n`)
