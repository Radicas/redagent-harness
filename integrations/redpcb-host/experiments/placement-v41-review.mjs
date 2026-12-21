/** Generate an offline V4.1 review; never overwrite the V4 baseline. */
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {loadTrial} from './placement-v4-review.mjs'
import {audit,search} from './placement-v41.mjs'
import {layoutPreview} from './placement-preview.mjs'
import {measure} from './placement-v2.mjs'
import {gridFor,render} from './placement-p3.mjs'

const out=process.argv[2]
assert.ok(/^[\w-]+$/.test(out??'') && !fs.existsSync(out),'Use a new directory inside .tmp')
const e=await loadTrial(),base=JSON.parse(fs.readFileSync('Power-V4-preview/V4-report.json','utf8'))
assert.equal(base.sourceHash,e.sourceHash)
assert.equal(base.after.crossings,248)
const start=performance.now(),result=search(e,base),elapsedMs=performance.now()-start
const evidence=audit(e,base,result)
const panels=[base.placements,result.placements].map((ps,i)=>{
  const grid=gridFor(e.proxy(ps,{trace:true}),125,90,2.5)
  return {name:i?'V4.1':'V4',bottom:0,grid,...(i?result.after:result.before)}
})
const h=base.targets[1]
const hits=panels[0].grid.cells.filter(c=>Math.max(Math.abs(c.x-h.x),Math.abs(c.y-h.y))<=2.5).flatMap(c=>c.hits)
const second=[...new Set(hits.flatMap(hit=>hit.refs))].filter(ref=>/^R\d+$/.test(ref)).sort().map(ref=>{
  const {footprint,group}=e.model.parts.get(ref)
  const pins=e.ipc.filter(p=>p.ref===ref).map(p=>({net:p.net,pin:p.pin,peers:e.ipc.filter(q=>q.net===p.net && q.ref!==ref).map(q=>`${q.ref}.${q.pin}`)}))
  return {ref,footprint,group,pins,allowed:base.refs.includes(ref)}
})
const changes=result.moves.map(to=>{
  const from=base.placements.find(p=>p.ref===to.ref)
  return {ref:to.ref,from,to,dxMil:to.x-from.x,dyMil:to.y-from.y}
})
const report={sourceHash:e.sourceHash,elapsedMs,...result,changes,second,...evidence,
  scope:'One V4 sweep plus at most one disjoint follow-up. Counts cover the sweep only, first failed check per proposal. No routing or DRC.'}
const preview=layoutPreview({...e.v2,baselineMetrics:measure(e.model,base.placements),best:{...e.v2.best,
  placements:result.placements,metrics:measure(e.model,result.placements)}},e.model.parts)
  .replace('STUDY     02','STUDY     04.1').replace('自动布局候选','V4.1 自动布局候选').replace('V1 → V2','V4 → V4.1')
  .replace(/估算线长 [^<]+/,`交叉 ${result.before.crossings} → ${result.after.crossings}　　MST ${result.before.treeMm.toFixed(2)} → ${result.after.treeMm.toFixed(2)} mm`)
const heat=render(panels)
assert.doesNotMatch(preview+heat,/NaN|undefined|Infinity/)
fs.mkdirSync(out)
for(const [file,data] of Object.entries({'V41-report.json':JSON.stringify(report,null,2)+'\n','V41-preview.svg':preview,'V41-compare.svg':heat})) {
  fs.writeFileSync(`${out}/${file}`,data,{flag:'wx'})
}
console.log(JSON.stringify({elapsedMs,kind:result.kind,tried:result.tried,counts:result.counts,byKind:result.byKind,best:result.best,
  hints:result.hints.length,changes,second:second.map(s=>[s.ref,s.group.reason,s.allowed]),sensitivity:evidence.sensitivity,
  removed:evidence.removed.length,added:evidence.added.length,after:result.after}))
