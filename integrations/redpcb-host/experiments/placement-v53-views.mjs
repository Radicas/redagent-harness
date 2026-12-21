/** Power-specific diagnostic views; do not turn a rejected pose into a placement output. */
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {loadChannels} from './placement-v53-review.mjs'
import {translate,validate,assess,failures} from './placement-v53.mjs'
const out=process.argv[2]
assert.ok(/^[\w-]+$/.test(out??''))
const report=JSON.parse(fs.readFileSync(`${out}/V53-report.json`,'utf8')),e=await loadChannels()
assert.equal(report.sourceHash,e.sourceHash)
assert.deepEqual(report.before,assess(e,e.start))
const {before,groups}=report, [four,six]=groups
const ink='#16384f',teal='#096e69',rust='#aa421e',muted='#4f6b7d'
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const text=(x,y,s,size=18,c=ink,w=400)=>`<text x="${x}" y="${y}" font-size="${size}" fill="${c}" font-weight="${w}">${esc(s)}</text>`
const box=(x,y,w,h,c,r=0)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${c}"/>`
const line=(x,y,u,v,c,width=2)=>`<line x1="${x}" y1="${y}" x2="${u}" y2="${v}" stroke="${c}" stroke-width="${width}"/>`
const sum=xs=>xs.reduce((a,b)=>a+b,0)
const fmt=v=>v.toFixed(2)
function save(file,title,subtitle,body){
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 990" font-family="Arial,Microsoft YaHei,sans-serif">
    ${box(0,0,1600,990,'#eff4f7')}${text(40,54,title,32,ink,700)}${text(40,94,subtitle,18,muted)}${body}</svg>\n`
  assert.doesNotMatch(svg,/NaN|undefined|Infinity/)
  fs.writeFileSync(`${out}/${file}.svg`,svg,{flag:'wx'})
}
const origin=e.start.find(p=>p.ref==='U3'), scale=.142, height=e.model.frame[3]*scale
function destination(p){return [(origin.x+p.dx)*scale,height-(origin.y+p.dy)*scale]}
for(const g of groups){
  assert.equal(g.accepted,null)
  assert.deepEqual(g.placements,e.start)
  const trial={...e,refs:g.refs}
  for(const p of [g.local,g.shortest]){
    const ps=translate(trial,p.dx,p.dy)
    validate(trial,ps)
    assert.deepEqual(assess(trial,ps),p.metrics)
    assert.deepEqual(failures(before,p.metrics),p.reasons)
  }
}
const panels=groups.map((g,i)=>{
  const fixed=e.start.filter(p=>!g.refs.includes(p.ref)).map(({ref,box:[l,b,r,t]})=>{
    const color=ref==='J1'?ink:['U1','U2','J3'].includes(ref)?'#9cb7c8':'#d6e1e8'
    return `<g><title>${esc(ref)}</title>${box(l*scale,height-t*scale,(r-l)*scale,(t-b)*scale,color)}${['J1','U1','U2','J3'].includes(ref)?text(l*scale+5,height-t*scale+15,ref,14,'white',700):''}</g>`
  }).join('')
  const dots=g.map.map(p=>{
    const [x,y]=destination(p)
    return `<circle cx="${x}" cy="${y}" r="${p.legal?4:1.3}" fill="${p.legal?teal:'#899fac'}"><title>Δ ${p.dx}, ${p.dy} mil · ${p.legal?'几何合法':esc(p.blockers.join(' / '))}</title></circle>`
  }).join('')
  const [x,y]=destination({dx:0,dy:0}),[a,b]=destination(g.local)
  return `<g transform="translate(${35+i*775} 137)">${box(0,0,753,694,'white',12)}${text(26,38,i?'06　双通道核心 + R7、R8 随动':'04　仅双通道核心',22,ink,700)}
    <g transform="translate(26 61)">${box(0,0,e.model.frame[2]*scale,height,'#f4f8fa')}${fixed}${dots}
    <circle cx="${x}" cy="${y}" r="8" stroke="white" stroke-width="2" fill="#3053ae"/><circle cx="${a}" cy="${b}" r="9" fill="none" stroke="${rust}" stroke-width="3"/></g>
    ${text(26,607,`几何合法 ${g.legal.length} / ${g.map.length}　　通过整板验收 ${g.passing}`,20,teal,700)}
    ${text(26,651,`最近合法平移 ${fmt(Math.min(...g.legal.map(p=>Math.hypot(p.dx,p.dy)))*.0254)} mm　·　最低交叉 ${Math.min(...g.legal.map(p=>p.metrics.crossings))} 次`,17,muted)}</g>`
}).join('')
save('V52-regions','V5.2　U3 / U4 同步靠近 J1：可选区域','蓝点为 U3 起点，青点为几何合法的 U3 目标，灰点为受阻位置，橙圈为该组 J1 两路合计最短的试探点。悬停查看位移及阻挡项。',panels+
  text(42,888,'两组都保持相对位置、角度与顶面不变。步距 80 mil（2.032 mm），只取两核心同时更靠近 J1 的位置。',19)+
  text(42,936,'采样点不代表连续空间。橙圈方案未通过全板验收，最终保留 V4.5 T 坐标。',20,rust,700))
const rows=[['V4.5 T 起点',before],['四件 · J1 侧最短',four.local.metrics],['六件 · J1 侧最短',six.local.metrics],['六件 · 全板树长最短',six.shortest.metrics]]
const table=rows.map(([label,m],i)=>{
  const y=226+i*64
  return box(44,y-34,1512,58,i===0?'#d9efea':'white',6)+[label,fmt(sum(m.channels)),fmt(sum(m.outputs)),m.crossings,fmt(m.treeMm),m.p95.toFixed(4),i?'拒绝':'保留'].map((s,k)=>text([65,385,605,845,1005,1230,1420][k],y,s,20,k===6&&i?rust:ink,k===6?700:400)).join('')
}).join('')
const titles=['试验方案','J1 两路合计','输出侧四网合计','全板交叉','全板 MST','需求 P95','结果'].map((s,k)=>text([65,385,605,845,1005,1230,1420][k],162,s,17,muted,700)).join('')
const changes=Object.entries(six.local.metrics.lengths).map(([n,v])=>[n,v-before.lengths[n]]).filter(([,v])=>Math.abs(v)>.001).sort((a,b)=>b[1]-a[1])
const bars=changes.map(([n,v],i)=>{
  const y=570+i*42
  return text(68,y,n,16)+box(340+Math.min(v*3,0),y-15,Math.abs(v*3),17,v>0?rust:teal,2)+text(651,y,`${v>0?'+':''}${fmt(v)}`,16,v>0?rust:teal)
}).join('')
const net=report.diagnostics[1].nets[0], manual=report.diagnostics[0].nets[0]
const edges=net.edges.map((p,i)=>text(855,665+i*53,`${p.from}　—　${p.to}`,19)+text(1340,665+i*53,`${fmt(p.mm)} mm`,19,ink,700)).join('')
save('V53-tradeoffs','V5.3　缩短接口侧连接，没有缩短全板树长','距离单位 mm。J1 两路为两组桥接焊盘距离；输出侧为四个网络的 MST。两列不可相加，均不是实际布线长度。',titles+table+
  box(40,470,750,448,'white',12)+text(68,515,'六件 · J1 侧最短试探点的各网树长变化',21,ink,700)+bars+
  box(820,470,740,448,'white',12)+text(855,515,'只读诊断　/　N424628',21,ink,700)+text(855,576,`人工 ${fmt(manual.mm)} mm　→　T ${fmt(net.mm)} mm`,23,teal,700)+edges+
  text(855,839,'直接端点是 U5 模块的 R12.1，不是 U5 引脚。',18,muted)+text(855,877,'本轮未移动此网络的任何器件。',18,muted)+
  text(42,962,'全部合法试探点均增加全板交叉和树长。受限采样结果不代表所有可能布局。',18,rust,700))
