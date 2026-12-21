/** Compare validated offline alternatives without changing the starting placement. */
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {audit,loadBase} from './placement-v54-review.mjs'
import {layoutPreview} from './placement-preview.mjs'
import {measure} from './placement-v2.mjs'
import {chains} from './placement-v54.mjs'

const out=process.argv[2]
assert.ok(/^[\w-]+$/.test(out??''))
const e=await loadBase(),report=JSON.parse(fs.readFileSync(`${out}/V54-report.json`,'utf8'))
assert.equal(report.sourceHash,e.sourceHash)
assert.deepEqual(report.chains,chains(e))
assert.deepEqual(report.results.map(r=>r.mode),['elastic','probe','joint'])
for(const r of report.results)assert.deepEqual(audit(e,r),r.diagnostics)
const [elastic,probe,joint]=report.results,base=joint.before
const ink='#18364c',teal='#08736a',orange='#a9441d',muted='#4d697e'
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const text=(x,y,s,size=18,c=ink,w=400)=>`<text x="${x}" y="${y}" font-size="${size}" fill="${c}" font-weight="${w}">${esc(s)}</text>`
const rect=(x,y,w,h,c,r=0)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${c}" rx="${r}"/>`
const fmt=n=>n.toFixed(2)
function save(name,svg){
  assert.doesNotMatch(svg,/NaN|undefined|Infinity/)
  fs.writeFileSync(`${out}/${name}.svg`,svg,{flag:'wx'})
}
function sheet(name,title,note,body){
  save(name,`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 980" font-family="Arial,Microsoft YaHei,sans-serif">${rect(0,0,1600,980,'#edf3f6')}
    ${text(42,55,title,32,ink,700)}${text(42,94,note,18,muted)}${body}</svg>\n`)
}
for(const r of [elastic,joint]){
  const m=measure(e.model,r.placements),preview=layoutPreview({...e.v2,baselineMetrics:measure(e.model,e.start),best:{...e.v2.best,placements:r.placements,metrics:m}},e.model.parts)
    .replace('STUDY     02','STUDY     05.4').replace('自动布局候选',r===joint?'V5.4 联合试验':'V5.4 固定测试点')
    .replace('V1 → V2','T → V5.4').replace(/估算线长 [^<]+/,`IPC 交叉 ${base.crossings} → ${r.after.crossings}　　MST ${fmt(base.treeMm)} → ${fmt(r.after.treeMm)} mm`)
    .replace('尚未写板或执行 DRC。','测试接触未验收，不写板，非 DRC。')
  save(`V54-${r.mode}`,preview)
}
const names=['V4.5 T 起点','仅调外围件','仅调测试点','联合试验']
const cols=[66,315,490,720,978,1200,1385]
const table=['方案','交叉数','MST (mm)','N424628 (mm)','交叉消失 / 新增','改变件数','位移和 (mm)'].map((t,k)=>text(cols[k],157,t,17,muted,700)).join('')+
  [null,elastic,probe,joint].map((r,i)=>{
    const y=215+62*i,m=r?.after??base,d=r?.diagnostics
    return rect(42,y-36,1516,57,i===3?'#d5eee9':'white',6)+[names[i],m.crossings,fmt(m.treeMm),fmt(m.lengths.N424628),d?`${d.removed.length} / ${d.added.length}`:'—',d?.changes.length??0,fmt(m.travelMm)].map((v,k)=>text(cols[k],y,v,21,i===3?teal:ink,600)).join('')
  }).join('')
const moves=joint.diagnostics.changes.map(({ref,from,to,mm},i)=>{
  const y=564+46*i
  return text(67,y,ref,18,ref.startsWith('TP')?orange:teal,700)+text(191,y,`(${from.x}, ${from.y}) → (${to.x}, ${to.y})`)+text(592,y,`${mm.toFixed(3)} mm`)
}).join('')
const bars=joint.diagnostics.networks.toSorted((a,b)=>b.before-b.after-(a.before-a.after)).map(({net,before,after},i)=>{
  const y=563+57*i
  return text(866,y,net)+rect(1060,y-16,(before-after)*38,18,teal,3)+text(1420,y,`${(before-after).toFixed(3)}`)
}).join('')
sheet('V54-compare','V5.4　外围件、测试点与联合调整','同一 V4.5 T 起点　/　202 件全顶面　/　固定 U3、U4、接口及保护器件　/　仅离线试验',table+
  rect(42,454,760,411,'white',10)+rect(824,454,734,411,'white',10)+text(67,506,'联合方案 · 器件原点变化 (mil)',22,ink,700)+moves+
  text(866,506,'联合方案 · 各网树长缩短量 (mm)',22,ink,700)+bars+
  text(42,909,'测试点保留原有 8 行和至少 80 mil 中心距，不代表治具可用。其余 75 个入选网络未变长，78 脚地网另核对投影半周长。',18)+
  text(42,945,'MST 与交叉均为 IPC 焊盘投影代理，不是实际布线、机械或测试验收。',17,muted))
const panels=[e.start,joint.placements].map((ps,i)=>{
  const trace=e.proxy(ps,{segments:true}),edges=trace.segments.filter(p=>p.net==='N424628')
  const xy=p=>[55+(p.point[0]-800)*.205,592-(p.point[1]-1400)*.205]
  const pads=new Map(edges.flatMap(p=>[p.a,p.b]).map(p=>[p.ref,p]))
  const lines=edges.map(({a,b})=>{
    const [x,y]=xy(a),[u,v]=xy(b),length=Math.hypot(a.point[0]-b.point[0],a.point[1]-b.point[1])*.0254
    return `<line x1="${x}" y1="${y}" x2="${u}" y2="${v}" stroke="#6c94ab" stroke-width="3"/>`+text((x+u)/2-28,(y+v)/2-12,fmt(length),16,muted,600)
  }).join('')
  const dots=[...pads.values()].map(p=>{
    const [x,y]=xy(p),color=p.ref==='TP44'?orange:teal
    return `<circle cx="${x}" cy="${y}" r="8" fill="${color}"/>`+text(x-35,y+32,`${p.ref}.${p.pin}`,17,color,700)
  }).join('')
  return `<g transform="translate(${40+i*770} 142)">${rect(0,0,750,657,'white',14)}${text(25,49,`${i?'V5.4 联合':'V4.5 T'}　·　${fmt((i?joint.after:base).lengths.N424628)} mm`,24,ink,700)}${lines}${dots}</g>`
}).join('')
sheet('V54-N424628','N424628　测试点跟随前后','橙色为 TP44，绿色为冻结或未变的焊盘。按相同坐标显示，数字为代理边长 (mm)，并非走线路径。',panels+
  text(43,857,'TP44 位移 22.352 mm，缩短一条边的同时拉长另一条边。C33 与 R12 之间的距离不变。',21,ink,600)+
  text(43,916,'人工参考仅 3.94 mm。移动测试点无法消除 R12、R13 和 C33 的大范围分散。',19,muted))
