import test from 'node:test'
import assert from 'node:assert/strict'
import {createProxy} from '../experiments/placement-v3-review.mjs'
import * as v4 from '../experiments/placement-v4.mjs'

function example() {
  const input = [[500,500],[600,600],[500,600],[600,500]].map(([x,y],i)=>({ref:['R1','U1','C1','U2'][i],x,y,side:'top',angle:0}))
  const ipc = input.map(({ref,x,y},i)=>({ref,x,y,pin:'1',net:i<2?'A':'B'}))
  ipc.push({...ipc[0],pin:'2',net:'C',x:510})
  const parts = new Map(input.map(({ref})=>[ref,{ref,area:400,box:[-10,-10,10,10],locked:false,
    footprint:'R0603',group:{role:ref[0]==='R'?'resistor':'other',issues:[],relation:'shared',anchors:[]},pads:[]}]))
  const model={parts,nets:new Map(),links:[],frame:[0,0,5000,3600],rules:{gap:5,edge:10},obstacles:[]}
  return {model,input,ipc,proxy:createProxy(ipc,new Map(input.map(p=>[p.ref,p])))}
}

test('a legal hotspot move reduces crossings without moving fixed endpoints or mutating inputs',()=>{
  const e=example(), copy=structuredClone([e.model,e.input,e.ipc])
  const result=v4.refine(e)
  assert.deepEqual(result.refs,['R1'])
  assert.deepEqual([result.before.crossings,result.after.crossings],[1,0])
  assert.deepEqual(result.placements.slice(1),e.input.slice(1))
  assert.ok(result.history.length>1 && result.history.every((v,i,a)=>!i || v<a[i-1]))
  assert.deepEqual([e.model,e.input,e.ipc],copy)
  e.model.parts=new Map([...e.model.parts].reverse())
  assert.deepEqual(v4.refine(e),result)
})

test('unknown lock, unresolved grouping, issue, capacitor and special package stay frozen',()=>{
  for(const patch of [{locked:undefined},{locked:true},{relation:'unresolved'},{issues:['check']},{role:'capacitor'},{footprint:'RESR2'}]) {
    const e=example(), part=e.model.parts.get('R1')
    Object.assign(part,patch); Object.assign(part.group,patch)
    assert.deepEqual(v4.refine(e).refs,[])
  }
  const e=example(); e.input.pop()
  assert.throws(()=>v4.refine(e))
})

test('reject lower totals that merely increase a nearby window, peak, length or alignment loss',()=>{
  const base={crossings:20,maxCell:8,windows:[12,8],centers:[8,4],maxWindow:12,peak:2,p95:1,treeMm:100,aligned:5}
  assert.ok(v4.acceptable(base,{...base,crossings:19}))
  for(const patch of [{windows:[9,9]},{centers:[5,5]},{maxWindow:13},{peak:2.1},{p95:1.1},{treeMm:101},{aligned:4},{maxCell:9}])
    assert.equal(v4.acceptable(base,{...base,crossings:19,...patch}),false)
})

test('review rejects unauthorized moves even when all placements are legal',()=>{
  const e=example(), result=v4.refine(e)
  assert.equal(typeof v4.verify,'function')
  v4.verify(e,result)
  result.placements[1].x+=10
  assert.throws(()=>v4.verify(e,result),/Frozen/)
})

test('hotspot detail retains fixed V3 cells and distinguishes manual network pairs from crossings',async()=>{
  const {detail} = await import('../experiments/placement-v4-views.mjs')
  const e=example(), result=v4.refine(e)
  const {grid,final}=v4.verify(e,result)
  const local=result.targets.map(h=>({...h,absentInManual:1,layouts:[e.input,e.input,result.placements]}))
  const svg=detail({...result,local},grid,final)
  assert.match(svg,/V3 · 1/)
  assert.match(svg,/V4 · 0/)
  assert.match(svg,/人工板/)
  assert.doesNotMatch(svg,/NaN|undefined/)
})
