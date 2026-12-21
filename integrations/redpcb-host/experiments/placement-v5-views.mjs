/** Draw immutable module comparisons. Diagram positions are explicitly separate from board coordinates. */
import fs from 'node:fs'
import assert from 'node:assert/strict'
const out=process.argv[2]
assert.ok(/^[\w-]+$/.test(out??''))
const {data,core,extended,layouts,comparisons,changes}=JSON.parse(fs.readFileSync(`${out}/V5-report.json`,'utf8'))
const ink='#17364c',muted='#4c697d',blue='#255a96',teal='#086c67',orange='#aa4722'
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const rect=(x,y,w,h,c,r=0)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${c}"/>`
const text=(x,y,s,size=17,color=ink,weight=400,anchor='start')=>`<text x="${x}" y="${y}" font-size="${size}" fill="${color}" font-weight="${weight}" text-anchor="${anchor}">${esc(s)}</text>`
const line=(x,y,u,v,c,w=2,dash='none')=>`<line x1="${x}" y1="${y}" x2="${u}" y2="${v}" stroke="${c}" stroke-width="${w}" stroke-dasharray="${dash}"/>`
function save(name,title,note,body){
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" font-family="Arial,Microsoft YaHei,sans-serif">
    ${rect(0,0,1600,1000,'#edf3f6')}${text(42,53,title,32,ink,700)}${text(42,93,note,18,muted)}${body}</svg>\n`
  assert.doesNotMatch(svg,/NaN|undefined|Infinity/)
  fs.writeFileSync(`${out}/${name}.svg`,svg,{flag:'wx'})
}
const coords={J1:[210,270],U3:[105,450],U4:[320,450],J2:[555,270],U6:[790,270],L1:[1045,270],X1:[1310,270],U5:[555,450],U8:[790,450],CM1:[998,450],U1:[1140,450],U2:[1282,450],U7:[1424,450]}
const links=core.pairs.map((p,i)=>{
  const weak=extended.pairs[i].local.filter(n=>!p.local.includes(n)), via=p.bridges.map(b=>b.ref)
  if(!p.weight&&!weak.length&&!via.length)return ''
  const [x,y]=coords[p.a],[u,v]=coords[p.b],cx=(x+u)/2,cy=(y+v)/2
  const label=[p.weight?`${p.weight} 网`:'',weak.length?`+${weak.length} 弱`:'',via.length?`${via.length} 桥`:''].filter(Boolean).join(' · ')
  return `<g><title>${esc([...p.local,...weak,...via].join(' / '))}</title>${line(x,y,u,v,p.weight?teal:via.length?orange:blue,2+p.weight,p.weight?'none':'8 5')}${rect(cx-65,cy-16,130,30,'white',10)}${text(cx,cy+5,label,15,ink,700,'middle')}</g>`
}).join('')
const nodes=data.modules.map(m=>{
  const [x,y]=coords[m.id]
  return `<g><title>${esc(m.role+' · '+m.core.join(' / '))}</title>${rect(x-49,y-32,98,64,ink,12)}${text(x,y-5,m.id,21,'white',700,'middle')}${text(x,y+18,`核心 ${m.core.length}`,14,'#bce4df',400,'middle')}</g>`
}).join('')
const list=comparisons.map((p,i)=>{
  const y=633+44*i, via=p.bridges.map(b=>b.ref).join(' / ')
  return text(68,y,`${p.a} — ${p.b}`,18,ink,700)+text(272,y,p.local.length)+text(418,y,via||'—')+
    text(810,y,p.local.length?`${p.values.manual.directMm.toFixed(2)} → ${p.values.T.directMm.toFixed(2)}`:'—',18,teal)+
    text(1175,y,via?`${p.values.manual.bridgeMm.toFixed(2)} → ${p.values.T.bridgeMm.toFixed(2)}`:'—',18,orange)
}).join('')
save('V5-topology','V5.1　13 个模块锚点与跨模块关系','实线：非电源地直接共网　·　橙色虚线：共享阻容桥接候选　·　蓝色虚线：仅弱关联扩展可见　·　位置为拓扑示意，不是 PCB 坐标。',
  rect(40,122,1520,405,'white',15)+text(66,163,'核心 = 锚点 + 强关联件　/　未连线不表示电气隔离　/　悬停查看网络或位号',17,muted)+links+nodes+
  rect(40,545,1520,355,'white',15)+text(68,587,'模块对',17,muted)+text(272,587,'直接网',17,muted)+text(418,587,'桥接候选',17,muted)+text(810,587,'直接距离合计 · 人工 → T (mm)',17,muted)+text(1175,587,'桥接两段合计 · 人工 → T (mm)',17,muted)+list+
  text(42,943,'T = V4.5 匹配顶面对照。每网取两模块最近焊盘，桥接按两侧分别取最近焊盘，不合并网络；两列均不是实际线长。',18)+
  text(42,975,'共地与电源线索另列。矩阵不授予器件移动权限；J3 存在证据冲突，保留未决。',16,muted))
const panel=(l,x,name)=>{
  const pt=m=>[x+34+m.x*5.5,675-m.y*5.5], idx=new Map(l.modules.map(m=>[m.id,m]))
  const edges=comparisons.map(p=>line(...pt(idx.get(p.a)),...pt(idx.get(p.b)),p.local.length?'#6f9ca4':orange,2,p.local.length?'none':'6 4')).join('')
  const members=l.modules.map(m=>m.members.map(p=>{
    const [u,v]=pt(m),a=u+p.dx*5.5,b=v-p.dy*5.5
    return `<g><title>${esc(p.ref)} / ${esc(m.id)}</title>${line(u,v,a,b,'#b9c6ce',1)}<circle cx="${a}" cy="${b}" r="4" fill="#849bac"/></g>`
  }).join('')).join('')
  const labels=l.modules.map(m=>{
    const [u,v]=pt(m),color=['J1','U3','U4'].includes(m.id)?orange:ink
    return `<g><title>${esc(m.id)} · ${m.side} · ${m.angle}°</title>${rect(u-18,v-11,36,22,color,5)}${text(u,v+5,m.id,13,'white',700,'middle')}</g>`
  }).join('')
  return rect(x,130,745,596,'white',14)+text(x+25,174,name,22,ink,700)+text(x+350,174,`交叉 ${l.crossings}　 MST ${l.treeMm.toFixed(1)} mm`,18,muted)+rect(x+34,180,687.5,495,'#f6f9fb')+edges+members+labels+line(x+34,695,x+89,695,ink,3)+text(x+98,700,'10 mm',15)
}
const channels=comparisons.filter(p=>p.a==='J1'&&['U3','U4'].includes(p.b))
const rows=channels.map((p,i)=>text(67,840+45*i,`${p.a} — ${p.bridges[0].ref} — ${p.b}`,19,orange,700)+text(333,840+45*i,`${p.values.manual.bridgeMm.toFixed(2)} → ${p.values.T.bridgeMm.toFixed(2)} mm`,19)).join('')
save('V5-modules','V5.0　人工板与算法布局的核心模块位置','相同顶视坐标与比例。浅灰点为强关联件，线段连接锚点，仅表示模块关系；背景为共同观察窗，不是人工板框。',
  panel(layouts.manual,40,'人工板 · 双面投影')+panel(layouts.T,815,'V4.5 T')+
  rect(40,750,1520,174,'white',12)+text(66,792,'重复通道 · 两段代理距离',20,ink,700)+rows+
  text(825,792,'非电源地网络中，树长增量最大的是',19,muted)+text(825,839,changes.find(n=>n.category==='local').net,25,teal,700)+
  text(825,882,`人工 ${changes.find(n=>n.category==='local').manualMm.toFixed(2)} mm　→　T ${changes.find(n=>n.category==='local').tMm.toFixed(2)} mm`,20)+
  text(42,967,'共享和弱关联器件不作为核心成员。只读对照，不表示已确定电气用途或合法移动方向。',17,muted))
const matrices=[core,extended].map((m,k)=>{
  const x=40+775*k
  return rect(x,130,745,745,'white',14)+text(x+34,178,`${k?'核心 + 弱关联':'核心'}　/　${m.total} 个跨模块网络`,23,ink,700)+m.ids.map((id,i)=>{
    const u=x+85+i*48,v=246+i*46
    return text(u+22,227,id,15,muted,700,'middle')+text(x+38,v+27,id,15,muted,700)+m.matrix[i].map((n,j)=>{
      const a=x+85+j*48
      return rect(a,v,46,44,i===j?'#d8e3eb':n?['','#9ed6cd','#62b9ad','#309087','#136f6a','#075652'][n]:'#f3f7f9',4)+
        (n?text(a+23,v+29,n,20,n>2?'white':ink,700,'middle'):'')
    }).join('')
  }).join('')
}).join('')
save('V5-matrix','V5.1　模块连接矩阵','每个跨模块非电源地网络贡献 1 分，均分给涉及的模块对。矩阵对称，仅计一次；灰色对角线不计分。',matrices+
  text(43,923,'空白表示该口径没有直接共网。弱关联扩展是敏感性对照，不改变核心归属；共享阻容的两段证据见拓扑图。')+
  text(43,962,'电源、地、超过 24 脚的网络和单脚网络不计入此矩阵。',16,muted))
