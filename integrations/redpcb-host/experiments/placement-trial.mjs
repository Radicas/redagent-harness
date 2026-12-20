/** Solve from a captured board and verify an independent RedPCB placement export. No editor writes. */
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { captureSnapshot } from '../capabilities/snapshot-capture.js'
import { extract, solve, evaluate } from './placement-solver.mjs'
import { compareFrames, measure } from './placement-v2.mjs'
import { layoutPreview } from './placement-preview.mjs'

const [folder, groupFile, mode] = process.argv.slice(2)
assert.ok(folder && groupFile && ['solve','verify','preview-v2'].includes(mode))
const read = name => readFileSync(`${folder}/${name}`, 'utf8')
const save = (name, text) => writeFileSync(`${folder}/${name}`, text, { flag: 'wx' })
const digest = name => createHash('sha256').update(readFileSync(`${folder}/${name}`)).digest('hex')
const groups = JSON.parse(readFileSync(groupFile, 'utf8'))
assert.equal(digest('input.rpcb'), groups.boardHash)
const { observed, components } = JSON.parse(read('source.json'))
const queues = Map.groupBy(observed, row=>row[0])
const data = await captureSnapshot(step=>queues.get(step).shift()[1], 'C:/board.rpcb', true)
assert.ok([...queues.values()].every(q=>!q.length))
const byToken = new Map(components.map(c=>[c.token,c]))
const names = observed.filter(([key])=>key==='components').flatMap(([,v])=>v.objects)
for(const c of data.components){
  const found=names.filter(row=>row.name===c.name)
  assert.ok(found.length===2 && found[0].token===found[1].token)
  const record=byToken.get(found[0].token)
  assert.ok(record?.editable && record.type==='component')
  assert.deepEqual(record.bbox,found[0].bbox)
  c.locked=record.locked
}
const rules={gap:15,edge:40,grid:60,passes:4}
const model=extract(data,groups.items,rules)
function parse(text){
  assert.match(text,/^UUNITS = MILS\s*$/m)
  const rows=[]
  for(const line of text.split(/\r?\n/)){
    if(!line.trim() || /^(#|UUNITS = MILS)/.test(line))continue
    const [ref,x,y,a,mirror,fp]=line.split('/').map(s=>s.trim())
    assert.ok(x&&y&&a&&!mirror&&fp===model.parts.get(ref)?.footprint,ref)
    rows.push({ref,x:+x,y:+y,angle:+a,side:'top'})
  }
  evaluate(model,rows)
  return rows
}
const original=read('original.txt')
const baseline=parse(original)
for(const p of baseline){
  const c=data.components.find(c=>c.name===p.ref)
  assert.ok(Math.abs(c.position[0]-p.x)<0.051&&Math.abs(c.position[1]-p.y)<0.051&&c.rotation===p.angle,p.ref)
}
function coordinates(result,geometry){
  const table=new Map(result.placements.map(p=>[p.ref,p]))
  const output=original.split(/\r?\n/).map(line=>{
    if(!line.trim()||/^(#|UUNITS = MILS)/.test(line))return line
    const fields=line.split('/'),p=table.get(fields[0].trim())
    for(const [i,v] of [[1,p.x.toFixed(1)],[2,p.y.toFixed(1)],[3,String(p.angle)]])fields[i]=v.padStart(fields[i].length-1)+' '
    return fields.join('/')
  }).join('\r\n')
  assert.deepEqual(evaluate(geometry,parse(output)).violations,[])
  return output
}
if(mode==='preview-v2'){
  const options=JSON.parse(read('concept.json'))
  const excluded=options.excludeObstacleForPreview
  if(excluded){
    assert.equal(excluded.layer,'ETCH/TOP')
    assert.deepEqual(model.obstacles.filter(s=>s.layer===excluded.layer),[excluded])
  }
  const trial={...model,obstacles:model.obstacles.filter(s=>s.layer!==excluded?.layer)}
  const comparison=compareFrames(trial,options.sizesMm)
  assert.ok(comparison.best,JSON.stringify(comparison.trials))
  const best=comparison.best
  const baselinePlan=JSON.parse(read('plan.json'))
  assert.equal(baselinePlan.sourceHash,groups.boardHash)
  const baselineMetrics=measure(model,baselinePlan.placements)
  assert.equal(baselineMetrics.violations.length,0)
  const report={sourceHash:groups.boardHash,groupSnapshot:groups.snapshotId,units:data.units,rules,options,
    obstacles:trial.obstacles,baselineMetrics,...comparison}
  const output=coordinates(best,{...trial,frame:best.frame})
  save('V2-preview.svg',layoutPreview(report,model.parts))
  save('V2-concept.json',JSON.stringify(report,null,2)+'\n')
  save('V2-concept.txt',output)
  console.log(best.w,best.h,best.metrics)
}else if(mode==='solve'){
  const result=solve(model)
  save('candidate.txt',coordinates(result,model))
  save('plan.json',JSON.stringify({sourceHash:groups.boardHash,groupSnapshot:groups.snapshotId,units:data.units,rules,frame:model.frame,obstacles:model.obstacles,...result},null,2)+'\n')
  console.log(result.initial,result.final,result.history,result.provisional)
}else{
  const proposed=parse(read('candidate.txt')),actual=parse(read('readback.txt'))
  const byRef = new Map(actual.map(p=>[p.ref,p]))
  const diff=proposed.filter(p=>{const a=byRef.get(p.ref);return !a||a.x!==p.x||a.y!==p.y||a.angle!==p.angle||a.side!==p.side})
  const metrics=evaluate(model,actual)
  console.log({read:actual.length,mismatches:diff.length,examples:diff.slice(0,3),violations:metrics.violations.length})
  assert.ok(diff.length===0 && metrics.violations.length===0)
  save('verified.json',JSON.stringify({count:actual.length,hash:digest('candidate.rpcb'),metrics},null,2)+'\n')
}
