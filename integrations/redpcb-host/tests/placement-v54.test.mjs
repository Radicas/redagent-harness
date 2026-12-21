import assert from 'node:assert/strict'
import test from 'node:test'
import {pose} from '../experiments/placement-solver.mjs'
import {guard,probeSites,chain,authorize} from '../experiments/placement-v54.mjs'

function fixture(){
  const parts=new Map(['TP44','TP1','C33','R12','R13','TP2'].map(ref=>[ref,{ref,box:[-10,-10,10,10],locked:false,footprint:'R0_3MM_PAD',
    group:{role:ref.startsWith('TP')?'test_point':'other',issues:[],reason:'independent_constraint'}}]))
  const model={parts,frame:[0,0,600,500],rules:{edge:10,gap:5},obstacles:[],links:[],nets:new Map()}
  const start=[...parts.values()].map((p,i)=>pose(p,80*(i+1),i===1?320:160,0))
  const ipc=start.filter(p=>!['TP1','TP2'].includes(p.ref)).map(p=>({ref:p.ref,net:'N424628',pin:p.ref==='R13'?'2':'1',mountType:'smt'}))
  const manual=start.map(p=>({...p,side:p.ref.startsWith('TP')?'bottom':'top',mountType:'smt'}))
  return {model,start,ipc,manual}
}

test('probe sites keep existing rows and enforce the full probe population pitch',()=>{
  const e=fixture(), sites=probeSites(e,e.start,'TP44')
  assert.ok(sites.length>0)
  assert.ok(sites.every(p=>[160,320].includes(p.y)&&Math.hypot(p.x-160,p.y-320)>=80))
  assert.ok(!sites.some(p=>p.x===240&&p.y===160))
  assert.ok(sites.some(p=>p.x===240&&p.y===320))
})

test('N424628 uses R12.1, not U5; a changed pin or an extra endpoint fails closed',()=>{
  const e=fixture(), expected=['R12.1','R13.2','C33.1','TP44.1']
  assert.deepEqual(chain(e.ipc,'N424628',expected),expected.toSorted())
  assert.throws(()=>chain(e.ipc.slice(1),'N424628',expected))
  assert.throws(()=>chain([...e.ipc,e.ipc[0]],'N424628',expected))
  assert.throws(()=>chain(e.ipc.map(p=>p.ref==='R12'?{...p,ref:'U5'}:p),'N424628',expected))
})

test('probe authorization cannot be borrowed by another test point or unresolved part',()=>{
  const e=fixture()
  authorize(e,'TP44')
  assert.throws(()=>authorize(e,'TP1'))
  assert.throws(()=>authorize(e,'C33'))
  e.model.parts.get('TP44').locked=true
  assert.throws(()=>authorize(e,'TP44'))
})

test('a probe-only gain is valid but cannot hide a longer output net or shifted hotspot',()=>{
  const a={crossings:10,treeMm:100,maxCell:5,maxWindow:10,centers:[5],windows:[9],aligned:10,probeRows:8,ground:120,peak:1,p95:.5,channels:[8,8],outputs:[5,5],paired:[3,6,3,6],lengths:{N424628:60,PULSE_OUT:4,N16414639:1}}
  const b={...a,treeMm:90,lengths:{...a.lengths,N424628:50}}
  assert.equal(guard(a,b),null)
  assert.ok(guard(a,a))
  for(const patch of [{ground:121},{probeRows:9},{channels:[9,6]},{centers:[6]},{lengths:{...b.lengths,PULSE_OUT:5,N16414639:0}},{lengths:{N424628:50}}])assert.ok(guard(a,{...b,...patch}))
})

test('follow candidates target actual network pads and do not depend on pad order',async()=>{
  const {follow}=await import('../experiments/placement-v54.mjs')
  const e=fixture(),pins=e.ipc.map(p=>({...p,point:[320,320]}))
  assert.equal(typeof follow,'function')
  const rows=follow(e,e.start,'TP44',pins)
  assert.deepEqual([rows[0].x,rows[0].y],[320,320])
  assert.deepEqual(follow(e,e.start,'TP44',pins.toReversed()),rows)
  assert.throws(()=>follow(e,e.start,'TP44',[]))
})

test('audit rejects a changed frozen part, off-row probe and stale geometry',async()=>{
  const {checkGeometry}=await import('../experiments/placement-v54.mjs')
  const e=fixture(), site=pose(e.model.parts.get('TP44'),240,320,0)
  assert.equal(typeof checkGeometry,'function')
  checkGeometry(e,e.start.with(0,site),'probe')
  assert.throws(()=>checkGeometry(e,e.start.with(0,site),'elastic'))
  assert.throws(()=>checkGeometry(e,e.start.with(0,{...site,box:e.start[0].box}),'probe'))
  assert.throws(()=>checkGeometry(e,e.start.with(0,pose(e.model.parts.get('TP44'),240,260,0)),'probe'))
  assert.throws(()=>checkGeometry(e,e.start.with(2,{...e.start[2],x:20}),'joint'))
})

test('a strong capacitor cannot drift away from its paired ground pad behind unchanged global ground span',()=>{
  const a={crossings:12,treeMm:80,maxCell:4,maxWindow:7,peak:1,p95:.5,windows:[7],centers:[4],aligned:6,probeRows:8,ground:100,
    channels:[4,5],outputs:[7,9],lengths:{N418004:10},paired:[3,6,3,6]}
  assert.equal(guard(a,{...a,crossings:11,paired:[3,6,2,7]}),'paired')
  assert.equal(guard(a,{...a,crossings:11,paired:[3,6,2,5]}),null)
})
