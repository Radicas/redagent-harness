/** Power IPC evidence is descriptive only: it does not grant flip or overlap permissions. */
import assert from 'node:assert/strict'
import {pose} from './placement-solver.mjs'

const key=p=>`${p.ref}.${p.pin}`
const sides=['top','bottom']
const count=items=>Object.fromEntries([...Map.groupBy(items,x=>x)].map(([k,v])=>[k,v.length]))

/** Access codes are specific to the frozen four-copper-layer Power export. */
export function contactType(record,access,side) {
  assert.ok(sides.includes(side))
  if (record==='317' && access==='A00') return 'through'
  assert.ok(record==='327' && access===(side==='top'?'A01':'A04'),`Unexpected ${record} ${access} on ${side}`)
  return 'smt'
}

/** Split projected MST edges by contact access, without assigning routing layers or via counts. */
export function splitEdges(trace,ipc,placements) {
  const contacts=new Map(ipc.map(p=>[key(p),p])), faces=new Map(placements.map(p=>[p.ref,p.side]))
  assert.equal(contacts.size,ipc.length)
  assert.equal(faces.size,placements.length)
  const access=p=>{
    const pin=contacts.get(key(p)), side=faces.get(p.ref)
    assert.ok(pin && pin.net===p.net && sides.includes(side) && ['through','smt'].includes(pin.mountType),key(p))
    return pin.mountType==='through'?'through':side
  }
  const edgeCounts={top:0,bottom:0,cross:0,through:0}, edges=[]
  for (const {net,a,b} of trace.segments) {
    const left=access(a),right=access(b)
    const kind=[left,right].includes('through')?'through':left===right?left:'cross'
    edgeCounts[kind]++
    edges.push({net,a:key(a),b:key(b),kind,mm:Math.hypot(a.point[0]-b.point[0],a.point[1]-b.point[1])*.0254})
  }
  assert.equal(edges.length,trace.edges)
  const nets=[...Map.groupBy(trace.pads,p=>p.net)].map(([net,pads])=>{
    const on=count(pads.map(access)), refs=[...new Set(pads.map(p=>p.ref))]
    const cross=edges.filter(e=>e.net===net && e.kind==='cross')
    return {net,refs,on,mixedComponents:new Set(refs.map(ref=>faces.get(ref))).size===2,
      mixedSmt:Boolean(on.top && on.bottom),crossEdges:cross.length,crossMm:cross.reduce((s,e)=>s+e.mm,0)}
  }).sort((a,b)=>b.crossEdges-a.crossEdges || b.crossMm-a.crossMm || a.net.localeCompare(b.net,'en'))
  return {edgeCounts,edges,nets,mixedComponentNets:nets.filter(n=>n.mixedComponents).length,
    mixedSmtNets:nets.filter(n=>n.mixedSmt).length,contacts:count(trace.pads.map(access))}
}

/** Use matching local envelopes only for projected area and spatial relationships, not as mechanical clearance. */
export function describe(model,placements,ipc,proxy) {
  const pins=Map.groupBy(ipc,p=>p.ref)
  const parts=placements.map(({ref,x,y,angle,side})=>{
    const part=model.parts.get(ref), types=new Set(pins.get(ref)?.map(p=>p.mountType))
    assert.ok(types.size===1 && [x,y].every(Number.isFinite),ref)
    const mountType=part.group.role==='mounting_hole'?'mechanical':[...types][0]
    return {...pose(part,x,y,angle,side),role:part.group.role,footprint:part.footprint,mountType,areaMm2:part.area*.0254**2}
  })
  const faces={}
  for (const side of sides) {
    const rows=parts.filter(p=>p.side===side), ordinary=rows.filter(p=>p.role!=='test_point')
    const area=ps=>ps.reduce((s,p)=>s+p.areaMm2,0)
    const areaByRole=Object.fromEntries([...Map.groupBy(rows,p=>p.role)].map(([role,ps])=>[role,area(ps)]))
    faces[side]={count:rows.length,roles:count(rows.map(p=>p.role)),types:count(rows.map(p=>p.mountType)),areaByRole,
      areaMm2:area(rows),nonTestAreaMm2:area(ordinary),nonTestRefs:ordinary.map(p=>p.ref).sort()}
  }
  const overlaps=[]
  for (const p of parts.filter(p=>p.side==='bottom')) for (const q of parts.filter(p=>p.side==='top')) {
    const [x,y,r,t]=p.box,[l,b,u,v]=q.box
    const w=Math.min(r,u)-Math.max(x,l), h=Math.min(t,v)-Math.max(y,b)
    if (w>0 && h>0) overlaps.push({bottom:p.ref,top:q.ref,topRole:q.role,bottomRole:p.role,areaMm2:w*h*.0254**2})
  }
  const index=new Map(parts.map(p=>[p.ref,p]))
  const links=model.links.filter(k=>index.get(k.a).side!==index.get(k.b).side).map(({a,b})=>({a,b,relation:model.parts.get(a).group.relation}))
  const trace=proxy(placements,{trace:true,segments:true})
  const split=splitEdges(trace,ipc,placements)
  const nonTestMixedSmtNets=split.nets.filter(n=>new Set(n.refs.map(ref=>index.get(ref))
    .filter(p=>p.role!=='test_point' && p.mountType==='smt').map(p=>p.side)).size===2).length
  const testCrossEdges=trace.segments.filter(({a,b},i)=>split.edges[i].kind==='cross' &&
    [a,b].some(p=>index.get(p.ref).role==='test_point')).length
  return {parts,faces,overlaps,links,nonTestMixedSmtNets,testCrossEdges,
    projected:{crossings:trace.crossings,treeMm:trace.treeMil*.0254},...split}
}

const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const text=(x,y,s,size=18,weight=400)=>`<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}">${esc(s)}</text>`
const palette={test_point:'#8252a1',capacitor:'#13796f',resistor:'#23619b',through:'#905128',other:'#455c73'}

/** Top-view projection on both faces. The common crop is not an inferred board outline. */
export function sheet({parts,faces,mixedSmtNets,edgeCounts},ipc) {
  const scale=.22, height=650
  const panels=sides.map((side,i)=>{
    const rows=parts.filter(p=>p.side===side)
    const blocks=rows.map(({ref,role,footprint,angle,box:[l,b,r,t],mountType})=>{
      const x=l*scale,y=height-t*scale,w=(r-l)*scale,h=(t-b)*scale
      const color=mountType==='smt'?palette[role]??palette.other:palette.through
      const turn=h>w*1.4?-90:0
      const size=Math.min(17,(turn?h:w)*1.35/ref.length,(turn?w:h)*.7)
      return `<g><title>${esc(ref)} · ${esc(footprint)} · ${angle}° · ${mountType}</title><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1.5" fill="${color}" stroke="white" stroke-width=".6"/>
        <text transform="translate(${x+w/2} ${y+h/2}) rotate(${turn})" text-anchor="middle" dominant-baseline="central" font-size="${size}" fill="white">${esc(ref)}</text></g>`
    }).join('')
    const pins=ipc.filter(p=>p.mountType==='through').map(p=>`<circle cx="${p.x*scale}" cy="${height-p.y*scale}" r="2.5" fill="#ffc66e" stroke="#623b11"><title>${esc(key(p))} · ${esc(p.net)}</title></circle>`).join('')
    const tp=rows.filter(p=>p.role==='test_point').length
    return `<g transform="translate(${40+810*i} 186)">${text(0,-24,`${i?'BOTTOM　底面':'TOP　顶面'}　${faces[side].count} 件　/　测试点 ${tp}　/　其他 ${rows.length-tp}`,22,700)}
      <rect width="780" height="650" fill="white"/>${blocks}${pins}<path d="M0 650h${10/.0254*scale}" stroke="#183650" stroke-width="4"/>${text(0,674,'10 mm',15)}</g>`
  }).join('')
  const legend=Object.values(palette).map((color,i)=>`<rect x="${40+i*204}" y="103" width="16" height="16" rx="3" fill="${color}"/>${text(65+i*204,118,['测试点','电容','电阻','通孔 / 安装孔','其他'][i],16)}`).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1670 964" font-family="Arial,Microsoft YaHei,sans-serif" fill="#193750"><rect width="100%" height="100%" fill="#eef3f7"/>
    ${text(40,48,'Power　人工布局 · 双面投影',34,700)}${text(40,81,'两面均从顶面俯视，坐标相同。金色圆点为双面可访问的通孔中心。白色区域为观察窗，不是板框。')}
    ${legend}${panels}${text(40,900,`2–24 脚网络　|　两面均有 SMT 焊盘 ${mixedSmtNets} 网　·　跨面 SMT 树边 ${edgeCounts.cross} 条　·　含通孔端点的树边 ${edgeCounts.through} 条`,21,700)}
    ${text(40,937,'占位框取自同封装快照。投影重叠不代表机械许可，跨面树边不等于过孔数量。')}</svg>\n`
}
