/** Replay the frozen Power comparison without reading a PCB or contacting an editor. */
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { captureSnapshot } from '../capabilities/snapshot-capture.js'
import { extract } from './placement-solver.mjs'
import { createProxy,readPowerPads } from './placement-v3-review.mjs'
import { refine,verify } from './placement-v4.mjs'
import { gridFor } from './placement-p3.mjs'

/** Reconstruct the exact V3 trial, retaining explicit lock state for selection. */
export async function loadTrial() {
  const read = path=>JSON.parse(fs.readFileSync(path,'utf8'))
  const {observed,components} = read('Power-V2-final/source.json')
  const groups = read('groups-frozen.json'), v2 = read('Power-V2-final/V2-concept.json')
  const v3 = read('Power-V3-preview/v3-fixed.json'), p3 = read('Power-P3/p3.json')
  for (const r of [v2,v3,p3]) assert.equal(r.sourceHash,groups.boardHash)
  assert.equal(v2.groupSnapshot,groups.snapshotId)
  assert.deepEqual(v3.frame,[125,90])
  assert.deepEqual(v3.rule,v2.rules)
  const queues = Map.groupBy(observed,r=>r[0])
  const board = await captureSnapshot(step=>queues.get(step).shift()[1],'C:/board.rpcb',true)
  const rows = observed.filter(([key])=>key==='components').flatMap(([,v])=>v.objects)
  const inventory = new Map(components.map(c=>[c.token,c]))
  for (const p of board.components) {
    const source = inventory.get(rows.find(r=>r.name===p.name)?.token)
    assert.ok(source?.editable && source.locked===false,p.name)
    p.locked=source.locked
  }
  const model = extract(board,groups.items,v2.rules)
  assert.deepEqual(model.obstacles,[v2.options.excludeObstacleForPreview])
  assert.equal(model.obstacles[0].layer,'ETCH/TOP')
  assert.deepEqual(v2.obstacles,[])
  model.obstacles=v2.obstacles
  model.frame=v2.best.frame
  for (const p of board.components) model.parts.get(p.name).locked=p.locked
  const {ipc,manual,original} = readPowerPads('p0-pads-80125da4/manual.ipc356','placed-check-8d41440e/placements.txt')
  const proxy = createProxy(ipc,original), input = v3.placements
  for (const [i,ps] of [manual,v2.best.placements,input].entries()) {
    assert.equal(ps.length,202)
    assert.ok(ps.every(p=>original.has(p.ref)))
    const {pads,hits,...m} = proxy(ps,{trace:true})
    assert.deepEqual(m,[v3.manual,v3.v2,v3.v3][i].routeProxy)
    assert.deepEqual([m.edges,pads.length,hits.length],[283,363,[63,270,250][i]])
    assert.deepEqual(gridFor({pads,hits},125,90,2.5),p3.panels[i].grid)
  }
  return {model,input,proxy,ipc,manual,v2,sourceHash:v3.sourceHash}
}

if (import.meta.main) {
  const out = process.argv[2]
  assert.ok(/^[\w-]+$/.test(out??'') && !fs.existsSync(out),'Use a new offline directory')
  const trial = await loadTrial()
  const start = performance.now(), result = refine(trial)
  const elapsedMs = performance.now()-start
  const {initial,trace,grid,final} = verify(trial,result)
  const manual = trial.proxy(trial.manual,{trace:true})
  const pair = h=>JSON.stringify(h.nets.toSorted())
  const manualPairs = new Set(manual.hits.map(pair))
  const local = result.targets.map(({x,y})=>{
    const cell = g=>g.cells.find(c=>c.x===x && c.y===y)
    const hits = cell(grid).hits
    const refs = [...new Set(hits.flatMap(h=>h.refs))]
    return {x,y,hits,after:cell(final).hits,absentInManual:hits.filter(h=>!manualPairs.has(pair(h))).length,
      layouts:[trial.manual,trial.input,result.placements].map(ps=>ps.filter(p=>refs.includes(p.ref)).map(({ref,x,y,angle,side})=>({ref,x,y,angle,side})))}
  })
  const sensitivity = [1.25,2.5,5].map(step=>({step,values:[initial,trace].map(t=>{
    const g = gridFor(t,125,90,step)
    return {peak:g.peak,p95:g.p95,maxCell:g.hotspots[0]?.crossings??0}
  })}))
  const report = {sourceHash:trial.sourceHash,elapsedMs,...result,local,sensitivity,
    limits:'Offline V3 trial only. Top-side R chips, 160 mil maximum displacement. IPC proxy, no copper, routing or DRC.'}
  fs.mkdirSync(out)
  fs.writeFileSync(`${out}/V4-report.json`,JSON.stringify(report,null,2)+'\n',{flag:'wx'})
  console.log({elapsedMs,refs:result.refs,tried:result.tried,feasible:result.feasible,before:result.before,after:result.after,
    moves:result.moves.map(m=>[m.ref,m.to.x-m.from.x,m.to.y-m.from.y,m.from.angle,m.to.angle]),history:result.history})
  console.log(JSON.stringify(sensitivity))
}
