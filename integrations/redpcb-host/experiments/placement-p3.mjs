import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createProxy, readPowerPads } from './placement-v3-review.mjs'

const mm = mil => Math.round(mil * .0254 * 1e9) / 1e9
const rank = names => [...Map.groupBy(names, n => n)].map(([name, rows]) => ({name,count:rows.length}))
  .sort((a,b) => b.count-a.count || a.name.localeCompare(b.name,'en'))

/** Allocate each eligible net's HPWL uniformly over its bounding rectangle, not over board capacity.
 * @param trace - IPC proxy trace in mils.
 * @param width - Common observation width in mm.
 * @param height - Common observation height in mm.
 * @param step - Square cell size in mm, evenly dividing both axes.
 * @returns Row-major cells from the lower left, with demand in mm/mm².
 */
export function gridFor(trace,width,height,step) {
  const cols = width/step, rows = height/step
  assert.ok(step>0 && cols>0 && rows>0 && Number.isSafeInteger(cols) && Number.isSafeInteger(rows))
  const cells = Array.from({length:rows*cols},(_,i)=>({
    x:i%cols*step, y:Math.floor(i/cols)*step, pads:0, crossings:0, demand:0, nets:[], hits:[]
  }))
  const index = (v,n) => Math.min(n-1,Math.floor(v/step))
  function locate({point}) {
    const [x,y] = point.map(mm)
    assert.ok(x>=0 && y>=0 && x<=width && y<=height,'Point outside observation window')
    return cells[index(y,rows)*cols+index(x,cols)]
  }
  for (const pad of trace.pads) locate(pad).pads++
  for (const hit of trace.hits) {
    const c = locate(hit)
    c.crossings++
    c.hits.push({xy:hit.point.map(mm),nets:hit.nets,refs:hit.refs,pins:hit.pins})
  }
  // A zero-span axis belongs to one strip, including at the outer window edge.
  function shares(values,n) {
    const lo = Math.min(...values), hi = Math.max(...values), weights = []
    for (let i=index(lo,n); i<=index(hi,n); i++) {
      const length = Math.min(hi,(i+1)*step)-Math.max(lo,i*step)
      if (hi===lo || length>0) weights.push([i,hi===lo ? 1 : length/(hi-lo)])
    }
    return {span:hi-lo,weights}
  }
  let hpwl = 0
  for (const [net,pads] of Map.groupBy(trace.pads,p=>p.net)) {
    const xs = shares(pads.map(p=>mm(p.point[0])),cols), ys = shares(pads.map(p=>mm(p.point[1])),rows)
    const length = xs.span+ys.span
    hpwl += length
    if (!length) continue
    for (const [i,wx] of xs.weights) for (const [j,wy] of ys.weights) {
      const c = cells[j*cols+i]
      c.demand += length*wx*wy/(step*step)
      c.nets.push(net)
    }
  }
  assert.ok(Math.abs(cells.reduce((s,c)=>s+c.demand*step*step,0)-hpwl)<1e-6)
  const sorted = cells.toSorted((a,b)=>b.demand-a.demand)
  const hotspots = []
  for (const c of cells.toSorted((a,b)=>b.crossings-a.crossings || b.demand-a.demand)) {
    if (!c.crossings || hotspots.length===5) break
    if (hotspots.some(h=>Math.hypot(h.x-c.x,h.y-c.y)<3*step)) continue
    hotspots.push({x:c.x,y:c.y,crossings:c.crossings,nets:rank(c.hits.flatMap(h=>h.nets)),refs:rank(c.hits.flatMap(h=>h.refs))})
  }
  return {step,cols,rows,hpwl,peak:sorted[0].demand,p95:sorted[Math.floor(cells.length*.05)].demand,
    peakXY:[sorted[0].x,sorted[0].y],hotspots,cells}
}

const escape = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const colors = ['#f3f7fa','#d4e9ec','#93ced0','#46a5ad','#236b91','#243f74','#261e50']
const levels = [0,.1,.25,.5,.75,1,1.5]

/** Draw fixed-scale Power observation windows. Numbers rank separated crossing cells, not density. */
export function render(panels) {
  const width = panels.length*560+40
  const text = (x,y,value,size=14,fill='#18354b',weight=400) =>
    `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" font-weight="${weight}">${escape(value)}</text>`
  const panel = ({name,bottom,grid,crossings,treeMm},i) => {
    const {cells,step,hotspots,peak,p95} = grid
    const tiles = cells.map(c=>{
      const color = colors[levels.findLastIndex(v=>c.demand>=v)]
      const tip = `(${c.x}, ${c.y}) mm · 需求 ${c.demand.toFixed(3)} · 焊盘 ${c.pads} · 交叉 ${c.crossings} · ${c.nets.join(' / ')}`
      return `<rect x="${c.x*4}" y="${(90-c.y-step)*4}" width="${step*4}" height="${step*4}" fill="${color}"><title>${escape(tip)}</title></rect>`
    }).join('')
    const markers = hotspots.map((h,j)=>`<g transform="translate(${4*(h.x+step/2)} ${4*(90-h.y-step/2)})">
      <circle r="10" fill="#b93814" stroke="white" stroke-width="2"/><text y="4.5" text-anchor="middle" fill="white" font-size="13" font-weight="700">${j+1}</text></g>`).join('')
    const list = hotspots.map((h,j)=>{
      const y = 535+j*35
      return text(20,y,`${j+1}`,15,'#b93814',700)+text(48,y,`${h.x} / ${h.y}`)+text(155,y,h.crossings,15,'#18354b',700)+
        text(204,y,h.refs.slice(0,3).map(r=>r.name).join(' · '))+text(375,y,h.nets[0].name,13)
    }).join('')
    return `<g transform="translate(${30+i*560} 128)"><rect width="540" height="705" rx="14" fill="white"/>
      ${text(20,35,name==='Manual'?'人工布局':name,23,'#143752',700)}${text(170,34,`底面 ${bottom} 件　·　交叉 ${crossings}　·　树长 ${Math.round(treeMm)} mm`,15)}
      <g transform="translate(20 56)">${tiles}<rect width="500" height="360" fill="none" stroke="#7595a7"/>${markers}</g>
      ${text(20,446,`需求峰值 ${peak.toFixed(3)}　　P95 ${p95.toFixed(3)}　　左下原点 · 每格 ${step} mm`,15)}
      <path d="M20 466H520" stroke="#dce6ee"/>
      ${text(20,500,'#')}${text(48,500,'X / Y (mm)')}${text(155,500,'交叉')}${text(204,500,'关联端点')}${text(375,500,'交叉最多的网络')}${list}</g>`
  }
  const legend = levels.map((v,i)=>`<rect x="${36+79*i}" y="88" width="18" height="14" rx="2" fill="${colors[i]}"/>${text(59+79*i,100,`≥${v}`,12)}`).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} 930" font-family="Arial,Microsoft YaHei,sans-serif">
    <rect width="100%" height="100%" fill="#e9f0f5"/>${text(36,40,'P3　布线需求与交叉热点',27,'#143752',700)}
    ${text(36,68,'色块：矩形均摊需求 (mm/mm²)　　红色编号：分散选取的交叉热点',15)}${legend}
    ${panels.map(panel).join('')}
    ${text(36,866,'共同观察窗 125 × 90 mm，非人工板框。坐标为网格左下角，两面合并投影。',14)}
    ${text(36,894,'仅统计 2–24 脚网络。端点未必在格内；不评估布线容量、可布通率或 DRC。',14)}
  </svg>\n`
}

if (import.meta.main) {
  const out = process.argv[2]
  assert.ok(/^[A-Za-z0-9_-]+$/.test(out ?? '') && !fs.existsSync(out),'Specify a new output directory name')
  const read = path => JSON.parse(fs.readFileSync(path,'utf8'))
  const v2 = read('Power-V2-final/V2-concept.json'), v3 = read('Power-V3-preview/v3-fixed.json')
  assert.equal(v2.sourceHash,v3.sourceHash)
  assert.deepEqual([v2.best.w,v2.best.h],[125,90])
  assert.deepEqual(v3.frame,[125,90])
  const {ipc,manual,original} = readPowerPads('p0-pads-80125da4/manual.ipc356','placed-check-8d41440e/placements.txt')
  const proxy = createProxy(ipc,original)
  const panels = [manual,v2.best.placements,v3.placements].map((ps,i)=>{
    const name = ['Manual','V2','V3'][i]
    assert.equal(ps.length,202)
    assert.ok(ps.every(p=>original.has(p.ref) && ['top','bottom'].includes(p.side) && [p.x,p.y,p.angle].every(Number.isFinite)))
    const trace = proxy(ps,{trace:true})
    const {pads,hits,...metrics} = trace
    assert.deepEqual(metrics,[v3.manual,v3.v2,v3.v3][i].routeProxy)
    assert.deepEqual([hits.length,pads.length,metrics.longNets.length,metrics.edges],[[63,270,250][i],363,80,283])
    const grid = gridFor(trace,125,90,2.5)
    const sensitivity = [1.25,5].map(step=>{
      const {peak,p95,peakXY,hotspots} = gridFor(trace,125,90,step)
      return {step,peak,p95,peakXY,top:hotspots[0]}
    })
    return {name,bottom:ps.filter(p=>p.side==='bottom').length,crossings:hits.length,treeMm:mm(metrics.treeMil),
      grid,sensitivity,byNet:rank(hits.flatMap(h=>h.nets)),byRef:rank(hits.flatMap(h=>h.refs))}
  })
  const report = {sourceHash:v3.sourceHash,windowMm:[125,90],pads:363,nets:80,edges:283,
    method:'Projected IPC MST strict crossings; per-net HPWL distributed over bounding boxes in mm/mm². No routing capacity or DRC.',panels}
  const files = new Map(panels.map(p=>[`${p.name}-congestion.svg`,render([p])]))
  files.set('congestion-compare.svg',render(panels))
  files.set('p3.json',JSON.stringify(report,null,2)+'\n')
  fs.mkdirSync(out)
  for (const [file,data] of files) fs.writeFileSync(`${out}/${file}`,data,{flag:'wx'})
  console.table(panels.map(p=>({name:p.name,crossings:p.crossings,peak:p.grid.peak,p95:p.grid.p95,treeMm:p.treeMm})))
}
