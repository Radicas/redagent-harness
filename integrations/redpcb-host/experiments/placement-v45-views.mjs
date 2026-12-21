/** Matched Power comparisons and a magnified projection study, drawn from verified offline data. */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {loadExperiment,inspectPlan} from './placement-v45-review.mjs'
import {check} from './placement-v45.mjs'
import {describe} from './placement-v42.mjs'

const out=process.argv[2]
assert.ok(/^[\w-]+$/.test(out??''))
const report=JSON.parse(fs.readFileSync(`${out}/V45-report.json`,'utf8')),e=await loadExperiment()
assert.equal(report.sourceHash,e.sourceHash)
assert.deepEqual(report.results.map(r=>r.id),['A','B','C','D','E','T'])
for(const r of report.results)assert.deepEqual(inspectPlan(e,r),r.diagnostics)
const [a,,c,d,,t]=report.results
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const ink='#193950',teal='#076b68',rust='#a94521'
const text=(x,y,s,size=19,color=ink,weight=400)=>`<text x="${x}" y="${y}" font-size="${size}" fill="${color}" font-weight="${weight}">${esc(s)}</text>`
const box=(x,y,w,h,fill,rx=0)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}"/>`
function save(name,title,subtitle,body){
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 960" font-family="Arial,Microsoft YaHei,sans-serif">
    ${box(0,0,1600,960,'#edf3f6')}${text(45,57,title,33,ink,700)}${text(45,99,subtitle,19)}${body}</svg>\n`
  assert.doesNotMatch(svg,/undefined|NaN|Infinity/)
  fs.writeFileSync(`${out}/${name}.svg`,svg,{flag:'wx'})
}
const names=['原始顶面','测试点到底面','单件翻面','至多双件翻面','测试点 + 阻容','匹配顶面对照']
const cols=[68,148,399,545,708,866,1058,1272,1398]
const header=['组','策略','底面件数','严格交叉','MST (mm)','较 A 缩短 (mm)','跨面边：测试 / 其他','对齐','最大九格']
const table=header.map((s,i)=>text(cols[i],172,s,17,'#526c7c',700)).join('')+report.results.map((r,i)=>{
  const y=221+i*62,m=r.metrics,f=r.diagnostics
  return box(45,y-33,1510,57,i%2?'#f9fbfc':'white',6)+[r.id,names[i],m.bottom,m.crossings,m.treeMm.toFixed(3),
    (a.metrics.treeMm-m.treeMm).toFixed(3),`${f.testCross} / ${f.otherCross}`,m.aligned,m.maxWindow].map((s,k)=>text(cols[k],y,s,20,k===0?teal:ink,k===0?700:400)).join('')
}).join('')
const bars=[t,c].map((r,i)=>{
  const y=687+65*i,n=r.stats.legal, projected=r.stats.projected
  return text(72,y,i?'底面':'顶面')+box(141,y-21,n*1.45,24,'#307b8b',3)+box(141+(n-projected)*1.45,y-21,projected*1.45,24,'#d28a43',3)+text(630,y,`${n} / ${r.stats.sampled}`,18)
}).join('')
const alt=d.projectedBest
assert.ok(alt && alt.pairs.length)
const patch=new Map(alt.changes.map(p=>[p.ref,p])), ps=e.start.map(p=>patch.get(p.ref)??p)
assert.deepEqual(check(e,'D',ps),alt.metrics)
const info=describe(e.model,ps,e.ipc,e.proxy)
assert.deepEqual(info.overlaps.map(o=>[o.bottom,o.top]),alt.pairs)
const [lower,upper]=alt.pairs[0]
save('V45-compare','V4.5　分面策略对照　/　Power','125 × 90 mm　·　202 件　·　同一 IPC 投影树　·　A 为 V4.4 顶面起点，T 使用与双面试验相同的位号和位移范围。',table+
  box(45,594,720,240,'white',14)+text(72,638,'可用的单件改动姿态',23,teal,700)+bars+text(72,800,'橙色表示与对面器件的占位框确实重叠，仅限指定配对。',17)+
  box(785,594,770,240,'white',14)+text(815,638,'单列观察　/　投影重叠候选中树长最短者',22,rust,700)+
  text(815,692,`${lower} 在底面，投影与 ${upper} 相交。交叉数 ${alt.metrics.crossings}，跨面 SMT 树边 ${alt.metrics.cross} 条。`)+
  text(815,741,`MST ${alt.metrics.treeMm.toFixed(3)} mm，比 A 缩短 ${(a.metrics.treeMm-alt.metrics.treeMm).toFixed(3)} mm。`)+
  text(815,797,'按交叉数优先、再比较跨面边数的规则，未选此方案。',17)+
  text(45,886,'跨面边按是否包含测试点分列。GND_POWER 的 78 脚另行核对，不混入 2–24 脚网络的投影树。',18)+
  text(45,922,'几何假设只用于离线对照；树边不是过孔，投影交叉不是布线或 DRC。',18))
const center=ps.find(p=>p.ref===lower)
const panels=[a.placements,ps].map((positions,i)=>{
  const x=45+i*770,y=176,scale=1.65
  const rows=positions.filter(p=>Math.abs(p.x-center.x)<480 && Math.abs(p.y-center.y)<480)
  const shapes=rows.toSorted((p,q)=>Number(p.ref===lower)-Number(q.ref===lower)).map(p=>{
    const [l,b,r,t]=p.box,dx=365+(l-center.x)*scale,dy=297-(t-center.y)*scale,w=(r-l)*scale,h=(t-b)*scale
    const color=p.ref===lower?rust:p.ref===upper?teal:'#839bad'
    const label=p.ref===upper?text(Math.max(8,dx+8),Math.max(26,dy+24),p.ref,20,'white',700):text(dx+6,dy+20,p.ref,15,'white',700)
    return `<g><title>${esc(p.ref)} · ${p.side} · ${p.angle}°</title><rect x="${dx}" y="${dy}" width="${w}" height="${h}" fill="${color}" fill-opacity=".79" stroke="${color}" stroke-width="2"/>${label}</g>`
  }).join('')
  const q=positions.find(p=>p.ref===lower)
  return text(x,151,i?'底面投影试验':'A · 顶面原位',23,ink,700)+`<defs><clipPath id="crop${i}"><rect width="735" height="594"/></clipPath></defs><g transform="translate(${x} ${y})" clip-path="url(#crop${i})">${box(0,0,735,594,'white')}${shapes}</g>`+
    text(x,816,`${lower}　${q.side} ${q.angle}°　·　原点 (${q.x.toFixed(1)}, ${q.y.toFixed(1)}) mil`,20,rust,700)
}).join('')
save('V45-projection',`V4.5　${lower} / ${upper}　局部投影研究`,'两图均为顶视、同中心同尺度。橙色为试验阻容，绿色为可配对的顶面器件，灰蓝为周围冻结占位。',panels+
  text(45,875,`相交面积 ${info.overlaps[0].areaMm2.toFixed(3)} mm²　·　仅表示包围框投影。连接涉及 ${info.nets.filter(n=>n.mixedSmt).map(n=>n.net).join('、')}。`)+
  text(45,920,'不假定高度、装配、测试接触或真实走线已通过检查；不是建议写入的布局。'))
