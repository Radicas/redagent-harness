/** Static review sheets for a verified Power candidate. No search or PCB access. */
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {loadTrial} from './placement-v4-review.mjs'
import {verify} from './placement-v4.mjs'
import {measure} from './placement-v2.mjs'
import {layoutPreview} from './placement-preview.mjs'
import {render} from './placement-p3.mjs'

const escape = s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const text = (x,y,s,size=17,color='#193750',weight=400)=>`<text x="${x}" y="${y}" font-size="${size}" fill="${color}" font-weight="${weight}">${escape(s)}</text>`
const sheet = (w,h,title,note,content)=>`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" font-family="Arial,Microsoft YaHei,sans-serif">
<rect width="100%" height="100%" fill="#f0f5f8"/>${text(40,50,title,30,'#153550',700)}${text(40,86,note,17,'#496778')}${content}</svg>\n`
const card = (x,y,w,h,body)=>`<g transform="translate(${x} ${y})"><rect width="${w}" height="${h}" rx="12" fill="white"/>${body}</g>`

/** Compare the same physical 3×3 windows, with separately identified manual endpoint layouts. */
export function detail(r,grid,final) {
  const rows = r.local.map(({x,y,layouts,absentInManual},i)=>{
    const maps = [grid,final].map((g,k)=>{
      const cells = g.cells.filter(c=>Math.max(Math.abs(c.x-x),Math.abs(c.y-y))<=2.5)
      const counts = cells.map(c=>{
        const dx = 64+(c.x-x)*25.6, dy = 64-(c.y-y)*25.6
        const dots = c.hits.map(h=>`<circle cx="${dx+(h.xy[0]-c.x)*25.6}" cy="${dy+64-(h.xy[1]-c.y)*25.6}" r="2.7" fill="#b73a12"><title>${escape(h.pins.join(' · '))}</title></circle>`).join('')
        return `<rect x="${dx}" y="${dy}" width="64" height="64" fill="${c.x===x&&c.y===y?'#ffdfb9':'#eaf1f6'}" stroke="white"/>${dots}${text(dx+5,dy+16,c.crossings,14,'#143650',700)}`
      }).join('')
      const m = k?r.after:r.before
      return `<g transform="translate(${275+k*222} 50)">${text(0,-17,`V${3+k} · ${m.centers[i]} 次　九格 ${m.windows[i]}`,16)}${counts}</g>`
    }).join('')
    const clouds = layouts.map((ps,k)=>{
      const xmin=Math.min(...ps.map(p=>p.x)), ymin=Math.min(...ps.map(p=>p.y))
      const points = ps.map(p=>{
        const dx=(p.x-xmin)*.0254*2.25, dy=190-(p.y-ymin)*.0254*2.25
        return `<circle cx="${dx}" cy="${dy}" r="4" fill="${p.side==='bottom'?'#9357a1':'#147c7c'}" stroke="white"><title>${escape(p.ref)} · ${p.angle}° · ${p.side}</title></circle>`
      }).join('')
      return `<g transform="translate(${745+k*300} 50)">${text(0,-17,['人工板 · 双面投影','V3 · 顶层','V4 · 顶层'][k],16)}<path d="M0 0V190H280" fill="none" stroke="#c5d5dc"/>${points}</g>`
    }).join('')
    return card(35,120+280*i,1650,260,text(22,42,`热点 0${i+1}`,24,'#136e74',700)+text(22,78,`X ${x}　Y ${y} mm`)+
      text(22,116,`原 ${r.before.centers[i]} 次中有 ${absentInManual} 次`)+text(22,144,'对应网络对在人工板')+text(22,172,'没有严格交叉。')+
      text(22,222,r.targets[i].refs.slice(0,3).map(t=>t.name).join(' · '),16)+maps+clouds)
  }).join('')
  return sheet(1720,130+280*r.local.length,'P4　三个原始热点的局部对照','左侧：每格 2.5 mm，橙底为原热点，红点为交叉。右侧：同组端点器件原点等比例平移对照，紫色为底面；悬停查看位号。',rows)
}

function compare(r,input) {
  const panels = [input,r.placements].map((ps,i)=>{
    const m=i?r.after:r.before
    const boxes=ps.map(({ref,box:[l,b,u,t]})=>{
      const changed=r.moves.some(move=>move.ref===ref)
      return `<rect x="${l*.1524}" y="${540-t*.1524}" width="${(u-l)*.1524}" height="${(t-b)*.1524}" fill="${changed?'#d94c15':'#7398aa'}" stroke="${changed?'#ab3511':'white'}"><title>${escape(ref)}</title></rect>`
    }).join('')
    const circles=r.targets.map((h,j)=>`<circle cx="${(h.x+1.25)*6}" cy="${540-(h.y+1.25)*6}" r="24" stroke="#12334f" fill="none" stroke-dasharray="4 3"/>${text((h.x+1.25)*6+26,540-(h.y+1.25)*6,`#${j+1}`,14,'#12334f',700)}`).join('')
    return card(30+i*820,115,800,705,text(25,44,`V${i+3}　交叉 ${m.crossings}　·　MST ${m.treeMm.toFixed(2)} mm`,23,'#153550',700)+
      `<g transform="translate(25 70)"><rect width="750" height="540" fill="#edf3f6" stroke="#456578"/>${boxes}${circles}</g>`+
      text(25,648,`原热点 ${m.centers.join(' / ')}　　最密九格 ${m.maxWindow}　　阻容对齐 ${m.aligned} / 102`,19)+text(25,680,`需求峰值 ${m.peak.toFixed(4)}　　P95 ${m.p95.toFixed(4)} mm/mm²`,17,'#426175'))
  }).join('')
  return sheet(1680,855,'Power　V3 与 V4 局部优化对照','橙色为发生过调整的电阻，虚线圈标记 V3 原热点。相同 125 × 90 mm 顶层预览；不代表布线或 DRC。',panels)
}

function paths(r) {
  const rows=r.moves.map(({from,to,ref,metrics},i)=>{
    const box = (p,color,dash)=>{
      const [l,b,u,t]=p.box
      return `<rect x="${480+(l-from.x)*1.6}" y="${115-(t-from.y)*1.6}" width="${(u-l)*1.6}" height="${(t-b)*1.6}" fill="none" stroke="${color}" stroke-width="3" stroke-dasharray="${dash}"/>`
    }
    const dx=to.x-from.x,dy=to.y-from.y, prev=i?r.moves[i-1].metrics:r.before
    return card(35,116+245*i,1130,225,text(24,48,`${i+1}　${ref}`,24,'#15556b',700)+
      text(24,91,`ΔX ${dx.toFixed(1)}　ΔY ${dy.toFixed(1)} mil`)+text(24,128,`${from.angle}° → ${to.angle}°`)+
      box(from,'#7794a8','6 4')+box(to,'#117875','none')+`<path d="M480 115l${dx*1.6} ${-dy*1.6}" stroke="#cb461f" stroke-width="3"/><circle cx="${480+dx*1.6}" cy="${115-dy*1.6}" r="5" fill="#cb461f"/>`+
      text(800,70,`交叉　${prev.crossings} → ${metrics.crossings}`)+text(800,107,`树长变化　${(metrics.treeMm-prev.treeMm).toFixed(3)} mm`)+text(800,144,`原热点　${metrics.centers.join(' / ')}`))
  }).join('')
  return sheet(1200,140+245*r.moves.length,'V4　逐步移动记录','每行以原器件为中心。虚线为原位，实线为新位，橙点为新原点。变化数值相对于上一步。',rows)
}

if (import.meta.main) {
  const out=process.argv[2]
  assert.ok(/^[\w-]+$/.test(out??''))
  const r=JSON.parse(fs.readFileSync(`${out}/V4-report.json`,'utf8')),trial=await loadTrial()
  assert.equal(r.sourceHash,trial.sourceHash)
  const {grid,final}=verify(trial,r)
  const report={...trial.v2,baselineMetrics:measure(trial.model,trial.input),best:{...trial.v2.best,
    placements:r.placements,metrics:measure(trial.model,r.placements)}}
  const preview=layoutPreview(report,trial.model.parts).replace('STUDY     02','STUDY     04')
    .replace('自动布局候选','V4 自动布局候选').replace('V1 → V2','V3 → V4')
    .replace(/估算线长 [^<]+/,`IPC 交叉 ${r.before.crossings} → ${r.after.crossings}　　最大单格 ${r.before.maxCell} → ${r.after.maxCell}`)
  const files={'V4-preview':preview,'V4-hotspots':detail(r,grid,final),'V3-V4-compare':compare(r,trial.input),
    'V4-moves':paths(r),'V4-congestion':render([{name:'V4',bottom:0,grid:final,...r.after}])}
  for (const [name,svg] of Object.entries(files)) {
    assert.doesNotMatch(svg,/NaN|undefined|Infinity/)
    fs.writeFileSync(`${out}/${name}.svg`,svg,{flag:'wx'})
  }
}
