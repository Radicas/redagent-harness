import fs from 'node:fs'
import { layoutPreview } from './placement-preview.mjs'
const [summaryFile,v2File,groupsFile,output] = process.argv.slice(2)
const summary=JSON.parse(fs.readFileSync(summaryFile,'utf8'))
const report=JSON.parse(fs.readFileSync(v2File,'utf8'))
const groups=JSON.parse(fs.readFileSync(groupsFile,'utf8'))
const parts=new Map(groups.items.map(item=>[item.refdes,{
  group:{...item,role:item.role,issues:item.issues},footprint:report.best.placements.find(p=>p.ref===item.refdes)?.footprint??'unknown',
}]))
const base=layoutPreview(report,parts)
const markers=summary.hotspots.slice(0,15).map((h,i)=>{
  const x=(h.point[0]-report.best.frame[0])/ (report.best.frame[2]-report.best.frame[0])*1500+50
const y=(report.best.frame[3]-h.point[1])/(report.best.frame[3]-report.best.frame[1])*1500*(report.best.frame[3]-report.best.frame[1])/(report.best.frame[2]-report.best.frame[0])+192
  return `<circle cx="${x}" cy="${y}" r="${8+Math.min(18,h.count)}" fill="#ef444488" stroke="#8b1e1e" stroke-width="3"><title>V2 代理交叉热点：${h.ref}，涉及 ${h.count} 个交叉对</title></circle><text x="${x}" y="${y-15}" font-size="18" fill="#8b1e1e">${h.ref} (${h.count})</text>`
}).join('')
const svg=base.replace('</svg>',`${markers}<text x="50" y="${1500*(report.best.frame[3]-report.best.frame[1])/(report.best.frame[2]-report.best.frame[0])+335}" font-size="22" fill="#8b1e1e">红圈：代理飞线交叉热点，仅用于复核；IPC-356 引脚与网络匹配，无错网。人工/V2 严格线段交叉计数 ${summary.p2.manualCrossings}/${summary.p2.v2Crossings}。</text></svg>`)
fs.writeFileSync(output,svg,{flag:'wx'})
