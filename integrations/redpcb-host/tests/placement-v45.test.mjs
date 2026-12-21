import test from 'node:test'
import assert from 'node:assert/strict'
import {pose,evaluate} from '../experiments/placement-solver.mjs'
import {space} from '../experiments/placement-v44.mjs'
import {createProxy} from '../experiments/placement-v3-review.mjs'

function example(){
  const parts=new Map(['R2','C13','DZ2','TP1'].map(ref=>[ref,{ref,box:[-10,-10,10,10],locked:false,footprint:'R0603',group:{issues:[],relation:'strong',role:ref==='R2'?'resistor':ref==='TP1'?'test_point':'capacitor'}}]))
  const model={frame:[0,0,600,400],rules:{edge:10,gap:5},obstacles:[],parts,nets:new Map(),links:[]}
  const start=[...parts.values()].map((p,i)=>pose(p,100+i*80,200,0))
  const rules=new Map(start.map(p=>[p.ref,{mountType:'smt',allowedSides:['top','bottom'],flipAllowed:true,allowProjection:true,
    projectionPeers:new Set(p.ref==='R2'?['C13']:['R2'])}]))
  return {model,start,rules,mode:'dual_side'}
}

test('pair evidence is reciprocal, not a blanket permission for opposite SMT faces',()=>{
  const e=example(),p=e.model.parts.get('R2')
  const check=x=>evaluate(e.model,e.start.with(0,pose(p,x,200,0,'bottom')),e).violations.length
  assert.equal(check(180),0)
  assert.equal(check(260),1)
  assert.equal(space(e.model,e.start,e,'R2','bottom',0)(260,200),false)
  e.rules.get('C13').projectionPeers.clear()
  assert.equal(check(180),1)
  e.rules.get('R2').projectionPeers.add('DZ2');e.rules.get('DZ2').mountType='through'
  assert.equal(check(260),1)
})

test('high-fanout trace preserves 25 numbered pins without changing the normal MST',()=>{
  const ps=Array.from({length:25},(_,i)=>({ref:`P${i}`,side:'top',angle:0,x:i*10,y:50}))
  const pins=ps.map(p=>({...p,pin:'1',net:'GND'})), proxy=createProxy(pins,new Map(ps.map(p=>[p.ref,p])))
  const normal=proxy(ps,{trace:true}), {largePads,...regular}=proxy(ps,{trace:true,large:true})
  assert.deepEqual(normal,regular);assert.equal(normal.edges,0)
  assert.equal(largePads?.length,25)
  assert.deepEqual(largePads[24].point,[240,50])
  assert.throws(()=>proxy(ps.slice(1),{large:true}),/Missing/)
})

function trial(){
  const {model,start}=example()
  // Isolate projection from the independent same-face RC alignment guard.
  model.parts.get('C13').group.role='diode'
  model.parts.get('DZ2').group.role='diode'
  const manual=start.map(p=>({...p,side:['R2','TP1'].includes(p.ref)?'bottom':'top',mountType:'smt',footprint:'R0603'}))
  const ipc=manual.map((p,i)=>({...p,pin:'1',net:i<2?'A':'B'}))
  ipc.push({...ipc[0],pin:'2',net:'B',x:105})
  const proxy=createProxy(ipc,new Map(manual.map(p=>[p.ref,p])))
  return {model,start,manual,ipc,proxy,targets:[],refs:['R2'],probes:['TP1'],pairs:[['R2','C13']]}
}

test('probe-only experiment changes the face but not XY, and cannot move a projection peer',async()=>{
  const {run,check}=await import('../experiments/placement-v45.mjs')
  const e=trial(), copy=structuredClone(e.start), b=run(e,'B')
  assert.equal(b.placements[3].side,'bottom')
  assert.equal(b.metrics.crossings,0)
  assert.deepEqual(e.start,copy)
  b.placements[3].x++
  assert.throws(()=>check(e,'B',b.placements))
  const c=run(e,'C');c.placements[1].x++
  assert.throws(()=>check(e,'C',c.placements))
})

test('unknown contacts, unlocked evidence gaps and unapproved pin pairs fail closed',async()=>{
  const {run}=await import('../experiments/placement-v45.mjs')
  for(const change of [e=>e.manual[0].mountType='unknown',e=>e.manual[1].mountType='through',e=>e.model.parts.get('R2').locked=true,
    e=>e.model.parts.get('R2').group.relation='unresolved',e=>e.pairs.push(['R2','TP1']),e=>e.ipc[0].mountType='through']){
    const e=trial();change(e);assert.throws(()=>run(e,'C'))
  }
})

test('single flip and matched top control preserve the same guard set',async()=>{
  const {run}=await import('../experiments/placement-v45.mjs')
  const e=trial(),c=run(e,'C'),top=run(e,'T')
  assert.equal(c.metrics.bottom,1)
  assert.equal(top.metrics.bottom,0)
  assert.ok(c.metrics.treeMm<top.metrics.treeMm)
  assert.equal(c.placements[0].side,'bottom')
  assert.ok(c.stats.projected>0)
  assert.ok(c.projectedBest.metrics.treeMm<top.metrics.treeMm)
  assert.equal(c.projectedBest.pairs[0].join('/'),'R2/C13')
  assert.deepEqual(c.placements.slice(1),e.start.slice(1))
})

test('a high-fanout net keeps its span when only a test contact changes side',async()=>{
  const {largeNets}=await import('../experiments/placement-v45.mjs')
  const e=trial(), ps=e.start.with(3,{...e.start[3],side:'bottom'})
  const pads=e.ipc.map(p=>({...p,point:[p.x,p.y]}))
  assert.equal(typeof largeNets,'function')
  const a=largeNets(e,e.start,pads),b=largeNets(e,ps,pads)
  assert.equal(a[1].hpwlMm,b[1].hpwlMm)
  assert.equal(b[1].bottomTest,1)
  assert.equal(b[1].bottomOther,0)
})

test('the combined plan preserves every probe origin and rejects a second change in the single-flip plan',async()=>{
  const {run,check}=await import('../experiments/placement-v45.mjs')
  const e=trial(), result=run(e,'E')
  assert.deepEqual(result.placements[3],pose(e.model.parts.get('TP1'),340,200,0,'bottom'))
  assert.throws(()=>check(e,'C',result.placements))
  assert.deepEqual(check(e,'E',result.placements),result.metrics)
  assert.deepEqual(run({...e,model:{...e.model,parts:new Map([...e.model.parts].reverse())}},'E'),result)
})
