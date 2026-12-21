/** Render frozen, independently checked Power experiments. No solver invocation. */
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {loadTrial} from './placement-v4-review.mjs'
import {layoutPreview} from './placement-preview.mjs'
import {measure} from './placement-v2.mjs'
import {policy,space,decision,review,contacts} from './placement-v44.mjs'

const out=process.argv[2]
assert.ok(/^[\w-]+$/.test(out??''))
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'))
const trial=await loadTrial(), {placements:start,targets}=read('Power-V41-final/V41-report.json')
const r=read(`${out}/V44-report.json`), {maps,passive,tests}=read(`${out}/V43-space.json`)
const manual=read('Power-V42-final/V42-report.json').manual.parts
assert.equal(trial.sourceHash,r.sourceHash)
const types=new Map(manual.map(p=>[p.ref,p.mountType]))
const records=fs.readFileSync('p0-pads-80125da4/manual.ipc356','utf8').split(/\r?\n/).filter(l=>/^3(?:17|27)/.test(l))
const e={...trial,start,manual,targets,ipc:contacts(trial,records)}
const options=policy(e,r.refs), faces=['top','bottom']
assert.deepEqual(review(e,start,options),r.before)
for(const face of faces)if(r[face])assert.deepEqual(review(e,r[face].placements,options),r[face].after)
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const text=(x,y,s,size=17,color='#18374b',weight=400)=>`<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${color}">${esc(s)}</text>`
const card=(x,y,w,h,body)=>`<g transform="translate(${x} ${y})"><rect width="${w}" height="${h}" rx="14" fill="white"/>${body}</g>`
function save(name,svg){
  assert.doesNotMatch(svg,/NaN|undefined|Infinity/)
  fs.writeFileSync(`${out}/${name}.svg`,svg,{flag:'wx'})
}
function sheet(name,title,note,h,body){
  save(name,`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 ${h}" font-family="Arial,Microsoft YaHei,sans-serif">
    <rect width="100%" height="100%" fill="#eef3f7"/>${text(42,55,title,33,'#16374e',700)}${text(42,94,note,19,'#456579')}${body}</svg>\n`)
}
const [,,w,h]=e.model.frame
function draw(box,color,label,scale){
  const [l,b,u,t]=box
  return `<rect x="${l*scale}" y="${(h-t)*scale}" width="${(u-l)*scale}" height="${(t-b)*scale}" rx="1" fill="${color}"><title>${esc(label)}</title></rect>`
}
const layers=['top','bottom','shared'].map((side,i)=>{
  const shapes=maps.layers[side].map(p=>draw(p.box,i===2?'#ae542b':'#6887a0',p.ref,.092)).join('')
  return card(40+510*i,125,495,415,text(20,37,`${['顶面 SMT','底面 SMT','两面共享 · 通孔及安装孔'][i]}　${maps.layers[side].length}`,21,'#16374e',700)+
    `<g transform="translate(20 62)"><rect width="${w*.092}" height="${h*.092}" fill="#edf3f6"/>${shapes}</g>`)
}).join('')
const sample=maps.samples.find(p=>p.ref==='R40')
const spaces=faces.map((side,i)=>{
  const angle=i?180:0, fits=space(e.model,start,options,'R40',side,angle), scale=.142
  const dots=[]
  for(let x=maps.step/2;x<w;x+=maps.step)for(let y=maps.step/2;y<h;y+=maps.step)if(fits(x,y))dots.push(`<circle cx="${x*scale}" cy="${(h-y)*scale}" r="3.4" fill="#08877f"/>`)
  assert.equal(dots.length,sample.angles.find(a=>a.angle===angle)[side])
  const blocks=start.filter(p=>p.ref!=='R40').map(p=>draw(p.box,types.get(p.ref)==='smt'?'#c8d5e0':'#c38a65',p.ref,scale)).join('')
  return card(40+770*i,615,750,590,text(24,38,`R40　${i?'底面 180°':'顶面 0°'}　·　合法采样点 ${dots.length} / ${maps.total}`,21,'#116b67',700)+
    `<g transform="translate(24 62)"><rect width="${w*scale}" height="${h*scale}" fill="#f2f7f7"/>${blocks}${dots.join('')}</g>`)
}).join('')
sheet('V43-space','V4.3　双面占位与可用空间','上排为 V4.1 起点的物理占位分类，不是布线层。下排按保守条件检查 R40 的原点位置，未授权异面投影重叠。',1270,
  layers+text(42,588,'绿色圆点：100 mil 网格中可放置该姿态的原点　·　灰蓝：其他 SMT 投影　·　棕色：共享占位',19)+spaces+
  text(40,1243,'125 × 90 mm　/　板边 40 mil　/　间距 15 mil　/　仅为离散样本，不是连续可用面积；延续指定顶层铜区排除假设。'))
const labels=['V4.1　原始起点','V4.4　顶面对照','V4.4　单件翻面']
const panels=[{placements:start,after:r.before},r.top,r.bottom].map((p,i)=>{
  if(!p)return card(40+510*i,125,495,565,text(20,40,labels[i])+text(20,90,'无合格候选'))
  const m=p.after, ref=p.ref??r.top?.ref??r.bottom?.ref
  const q=p.placements.find(a=>a.ref===ref)
  const blocks=p.placements.map(a=>draw(a.box,a===q?'#c84320':types.get(a.ref)==='smt'?'#a9c1cd':'#536c7b',a.ref,.092)).join('')
  const callout=q?`<circle cx="${q.x*.092}" cy="${(h-q.y)*.092}" r="13" fill="none" stroke="#be3e19" stroke-width="2"/>`:''
  return card(40+510*i,125,495,565,text(20,36,labels[i],22,'#153950',700)+
    `<g transform="translate(20 58)"><rect width="${w*.092}" height="${h*.092}" fill="#eff4f7"/>${blocks}${callout}</g>`+
    text(20,421,q?`${ref}　${q.side==='top'?'顶面':'底面'} ${q.angle}°　·　位移 ${m.travelMm.toFixed(3)} mm`:'原始起点',18,'#a73e20',700)+
    text(20,462,`严格交叉 ${m.crossings}　　MST ${m.treeMm.toFixed(3)} mm`,20)+text(20,501,`跨面 SMT 树边 ${m.cross}　　混合面 SMT 网络 ${m.mixed}`)+
    text(20,538,`最大单格 ${m.maxCell}　　最大九格 ${m.maxWindow}　　对齐 ${m.aligned}`))
}).join('')
const verdict={top:'优先顶面对照：没有证据表明增加贴装面更有利。',review:'翻面收益与跨面代价需要另行复核。',baseline:'无合格改善，保留原始起点。'}[decision(r)]
sheet('V44-compare','V4.4　同一搜索范围下的分面对照','红圈为对照位号，底面也按顶视投影显示。跨面 SMT 树边单列，不折算为过孔数或虚构的线长。',880,
  panels+text(42,752,verdict,25,'#0a7169',700)+text(42,799,`候选 ${r.refs.join('、')}　·　${passive.length} 件阻容与 ${tests.length} 个测试点另做原位情景分析，不批量翻面。`,18)+
  text(42,841,'这是离线几何和网络代理比较，不是布线、装配或 DRC 验收。'))
if(decision(r)==='top'){
  const ps=r.top.placements
  const preview=layoutPreview({...trial.v2,baselineMetrics:measure(e.model,start),best:{...trial.v2.best,placements:ps,metrics:measure(e.model,ps)}},e.model.parts)
    .replace('STUDY     02','STUDY     04.4').replace('自动布局候选','V4.4 顶面对照').replace('V1 → V2','V4.1 → V4.4')
  save('V44-top-preview',preview)
}
