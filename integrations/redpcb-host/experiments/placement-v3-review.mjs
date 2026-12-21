import fs from 'node:fs'
import assert from 'node:assert/strict'
import { captureSnapshot } from '../capabilities/snapshot-capture.js'
import { extract, evaluate } from './placement-solver.mjs'
import { alignedCount, optimizePlacement } from './placement-v3.mjs'

const refs = ['U6','U7','U8','L1','R29','R30','R31','R32','R33','R34','R35','C36','C37','C38','C39','C40','C41','C47','C48','C49','C50','C51','C52','C53','C54','C55','R7','R8','R40','R41','C31','C32','DZ2','DZ3','F2','F3','U3','U4','U1','U2','CM1','C3','C13','C22','C21','C29','CT2']
const orientation = (a,b,c) => (b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0])
const distance = (a,b) => Math.hypot(a[0]-b[0], a[1]-b[1])

/** Bind IPC records to manual origins once; keep the IPC order for equal-length MST edges. */
export function createProxy(ipc, original) {
  assert.equal(new Set(ipc.map(p => `${p.ref}.${p.pin}`)).size, ipc.length, 'Duplicate IPC pin')
  const netPins = Map.groupBy(ipc.filter(pin => pin.net !== 'N/C'), pin => pin.net)
  function transform(pin, placement) {
    const anchor = original.get(pin.ref)
    assert.ok(anchor && placement, `Missing placement: ${pin.ref}.${pin.pin}`)
    let x = pin.x-anchor.x, y = pin.y-anchor.y
    const old = -anchor.angle*Math.PI/180
    ;[x,y] = [x*Math.cos(old)-y*Math.sin(old), x*Math.sin(old)+y*Math.cos(old)]
    if (anchor.side === 'bottom') x = -x
    if (placement.side === 'bottom') x = -x
    const a = placement.angle*Math.PI/180
    return [placement.x+x*Math.cos(a)-y*Math.sin(a), placement.y+x*Math.sin(a)+y*Math.cos(a)]
  }
  return function proxyFor(placements, {trace = false, segments = false, large = false} = {}) {
    const details = trace ? {pads:[],hits:[]} : null
    const largePads = []
    const point = new Map(placements.map(p => [p.ref,p])), edges = [], longNets = []
    assert.equal(point.size, placements.length, 'Duplicate placement')
    let treeMil = 0
    for (const [net,pads] of netPins) {
      if (pads.length < 2 || (pads.length > 24 && !large)) continue
      const rows = pads.map(pin => ({ref:pin.ref, pin:pin.pin, net, point:transform(pin,point.get(pin.ref))}))
      if (pads.length > 24) { largePads.push(...rows); continue }
      if (trace) details.pads.push(...rows)
      const used = new Set([0])
      let length = 0
      while (used.size < rows.length) {
        let best = Infinity, from, to
        for (const i of used) for (let j=0; j<rows.length; j++) {
          if (used.has(j)) continue
          const d = distance(rows[i].point, rows[j].point)
          if (d < best) { best = d; from = i; to = j }
        }
        assert.ok(Number.isFinite(best), `Invalid IPC coordinates: ${net}`)
        used.add(to)
        edges.push({net, a:rows[from], b:rows[to], pair:pads.length===2})
        treeMil += best
        length += best
      }
      longNets.push({net, treeMil:length})
    }
    let crossings = 0, pairCrossings = 0
    for (let i=0; i<edges.length; i++) for (let j=i+1; j<edges.length; j++) {
      const a = edges[i], b = edges[j]
      if (a.net === b.net || a.a.ref === b.a.ref || a.a.ref === b.b.ref || a.b.ref === b.a.ref || a.b.ref === b.b.ref) continue
      const p = a.a.point, q = a.b.point, r = b.a.point, s = b.b.point
      if (orientation(p,q,r)*orientation(p,q,s)<0 && orientation(r,s,p)*orientation(r,s,q)<0) {
        crossings++
        if (trace) {
          const fraction = orientation(r,s,p)/(orientation(r,s,p)-orientation(r,s,q))
          const ends = [a.a,a.b,b.a,b.b]
          details.hits.push({point:p.map((v,k)=>v+fraction*(q[k]-v)), nets:[a.net,b.net],
            refs:[...new Set(ends.map(e=>e.ref))], pins:ends.map(e=>`${e.ref}.${e.pin}`)})
        }
        if (a.pair && b.pair) pairCrossings++
      }
    }
    return {crossings, pairCrossings, edges:edges.length, treeMil, longNets, ...details, ...(segments?{segments:edges}:{}), ...(large?{largePads}:{})}
  }
}

/** Read the frozen Power IPC and origins without starting a placement search. */
export function readPowerPads(ipcFile, manualFile) {
  const read = name => fs.readFileSync(name,'utf8')
  const ipc = read(ipcFile).split(/\r?\n/).filter(l=>/^3(?:17|27)/.test(l)).map(line=>{
    const n = line.match(/X([+-]\d+)Y([+-]\d+)X\d+Y\d+/)
    const net = line.slice(3,20).trim(), ref = line.slice(20,26).trim(), pin = line.slice(27,31).trim()
    assert.ok(n && net && ref && pin,line)
    return {net,ref,pin,x:Number(n[1])/10,y:Number(n[2])/10}
  })
  assert.equal(ipc.length,457)
  assert.equal(ipc.filter(p=>p.net==='N/C').length,15)
  const manual = read(manualFile).split(/\r?\n/).filter(l=>/^\w+\s+\//.test(l)).map(line=>{
    const [ref,x,y,angle,side] = line.split('/').map(v=>v.trim())
    return {ref,x:+x,y:+y,angle:+angle,side:side==='m'?'bottom':'top'}
  })
  const original = new Map(manual.map(p=>[p.ref,p]))
  assert.equal(original.size,202)
  assert.equal(manual.length,202)
  return {ipc,manual,original}
}

if (import.meta.main) {
  const [folder,groupsFile,ipcFile,manualFile,v2File,output,svgFile] = process.argv.slice(2)
  assert.ok(folder && groupsFile && ipcFile && manualFile && v2File && output?.endsWith('.json') && svgFile?.endsWith('.svg'))
  const read = name => fs.readFileSync(name,'utf8')
  const {observed,components} = JSON.parse(read(`${folder}/source.json`)), groups = JSON.parse(read(groupsFile))
  const v2 = JSON.parse(read(v2File)), base = v2.best.placements
  assert.equal(groups.boardHash,v2.sourceHash)
  assert.equal(groups.snapshotId,v2.groupSnapshot)
  const queues = Map.groupBy(observed,r=>r[0])
  const board = await captureSnapshot(step=>queues.get(step).shift()[1],'C:/board.rpcb',true)
  const inventories = observed.filter(([key])=>key==='components').flatMap(([,v])=>v.objects)
  const tokens = new Map(components.map(c=>[c.token,c]))
  for (const part of board.components) {
    const row = inventories.find(x=>x.name===part.name)
    assert.ok(row && tokens.get(row.token)?.editable)
    part.locked = tokens.get(row.token).locked
  }
  const model = extract(board,groups.items,v2.rules)
  assert.equal(model.obstacles.length,1)
  assert.equal(model.obstacles[0].layer,'ETCH/TOP')
  assert.deepEqual(model.obstacles[0],v2.options.excludeObstacleForPreview)
  assert.deepEqual(v2.obstacles,[])
  const trial = {...model,frame:v2.best.frame,obstacles:v2.obstacles}
  const {ipc,manual,original} = readPowerPads(ipcFile,manualFile)
  assert.equal(base.length,202)
  assert.ok(base.every(p=>original.has(p.ref)))
  const proxyFor = createProxy(ipc,original)
  const manualMetric = proxyFor(manual), v2Metric = proxyFor(base)
  assert.deepEqual([manualMetric.crossings,v2Metric.crossings],[63,270])
  const options = {passes:2,step:80,alignTol:240,routeWeight:.5,refs}
  const start = performance.now()
  const result = optimizePlacement(trial,base,{...options,proxyFor})
  const elapsedMs = performance.now()-start
  const v3Metric = proxyFor(result.placements)
  assert.equal(result.before.crossings,v2Metric.crossings)
  assert.equal(result.after.crossings,v3Metric.crossings)
  assert.equal(v3Metric.edges,v2Metric.edges)
  assert.deepEqual(evaluate(trial,result.placements).violations,[])
  const changes = result.placements.map((p,i)=>{
    const q = base[i]
    assert.equal(p.ref,q.ref)
    assert.equal(p.side,q.side)
    return {ref:p.ref,dx:p.x-q.x,dy:p.y-q.y,rotation:((p.angle-q.angle+540)%360)-180}
  }).filter(c=>c.dx || c.dy || c.rotation)
  assert.ok(changes.every(c=>refs.includes(c.ref)))
  const deltas = {moved:changes.filter(c=>c.dx||c.dy).length,rotated:changes.filter(c=>c.rotation).length,
    v3VsV2:v3Metric.crossings-v2Metric.crossings,treeMil:v3Metric.treeMil-v2Metric.treeMil,changes}
  const report = {sourceHash:groups.boardHash,frame:[v2.best.w,v2.best.h],refinedCount:refs.length,rule:model.rules,options,elapsedMs,
    routeProxy:'IPC-356 Euclidean MST for 2–24 connected pads per net; strict crossings excluding shared refs. Not routing or DRC.',
    manual:{count:manual.length,routeProxy:manualMetric},
    v2:{geometry:result.before,aligned60:alignedCount(trial,base,60),routeProxy:v2Metric},
    v3:{metrics:result.after,aligned60:alignedCount(trial,result.placements,60),routeProxy:v3Metric,history:result.history},
    deltas,placements:result.placements}
  fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n',{flag:'wx'})
  const [,,w,h] = trial.frame, scale = 700/h
  const boxes = result.placements.map(({ref,box:[l,b,r,t]})=>{
    const color = changes.some(c=>c.ref===ref)?'#178071':'#89959c'
    return `<rect x="${l}" y="${h-t}" width="${r-l}" height="${t-b}" fill="${color}"><title>${ref}</title></rect>`
  })
  const labels = changes.map(({ref,dx,dy,rotation},i)=>
    `<text x="${1040+220*Math.floor(i/24)}" y="${95+(i%24)*28}">${ref}　${dx}, ${dy} mil　${rotation}°</text>`)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1500 820" font-family="Arial,Microsoft YaHei,sans-serif">
    <text x="30" y="40" font-size="24">V2 → V3　IPC 代理交叉 ${v2Metric.crossings} → ${v3Metric.crossings}　绿色为改动件，不是布线或 DRC</text>
    <g transform="translate(30 70) scale(${scale})"><rect width="${w}" height="${h}" fill="#f0f4f7"/>${boxes.join('')}</g>
    ${labels.join('')}</svg>`
  fs.writeFileSync(svgFile,svg,{flag:'wx'})
  console.log(JSON.stringify({elapsedMs,history:result.history,changes:changes.length,moved:deltas.moved,rotated:deltas.rotated,
    crossings:[manualMetric.crossings,v2Metric.crossings,v3Metric.crossings],treeMil:[v2Metric.treeMil,v3Metric.treeMil],
    aligned60:[report.v2.aligned60,report.v3.aligned60],aligned240:[result.before.alignedCount,result.after.alignedCount],
    violations:[result.before.violations,result.after.violations]}))
}
