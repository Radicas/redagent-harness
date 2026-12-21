import test from 'node:test'
import assert from 'node:assert/strict'
import {pose,evaluate} from '../experiments/placement-solver.mjs'
import {createProxy} from '../experiments/placement-v3-review.mjs'
import {space,policy,search,review} from '../experiments/placement-v44.mjs'

function fixture(){
  const parts=new Map(['R2','U1'].map(ref=>[ref,{ref,locked:false,footprint:'R0603',box:[-25,-10,10,10],group:{role:ref==='R2'?'resistor':'ic_or_module',relation:'strong',issues:[]}}]))
  const model={parts,frame:[0,0,500,500],rules:{edge:10,gap:5},obstacles:[{side:'bottom',box:[50,50,80,80]}],nets:new Map(),links:[]}
  const start=[pose(parts.get('R2'),100,200,0),pose(parts.get('U1'),300,200,0)]
  const manual=start.map((p,i)=>({...p,side:i?'top':'bottom',mountType:'smt',footprint:'R0603'}))
  const ipc=manual.map(p=>({...p,pin:'1',net:'N'}));ipc.push(...ipc.map(p=>({...p,pin:'2',net:'M'})))
  const proxy=createProxy(ipc,new Map(manual.map(p=>[p.ref,p])))
  return {model,start,manual,ipc,proxy,targets:[]}
}

test('origin map agrees with full legality for mirrored asymmetric parts, obstacles and exact clearance',()=>{
  const e=fixture(), options=policy(e,['R2'])
  for(const side of ['top','bottom']) for(const angle of [0,90,180,270]){
    const fits=space(e.model,e.start,options,'R2',side,angle)
    for(const x of [10,20,35,55,85,100,250,260,265,300,340,480])for(const y of [20,60,200]){
      const p=pose(e.model.parts.get('R2'),x,y,angle,side)
      assert.equal(fits(x,y),!evaluate(e.model,[p,e.start[1]],options).violations.length,`${x}/${y}/${side}/${angle}`)
    }
  }
})

test('trial permission requires matching manual side, confirmed resistor, lock and both surface pins',()=>{
  for(const patch of [e=>e.manual[0].side='top',e=>e.manual[0].footprint='R0805',e=>e.ipc[0].mountType='through',
    e=>e.model.parts.get('R2').locked=true,e=>e.model.parts.get('R2').group.role='capacitor',e=>e.model.parts.get('R2').group.relation='unresolved']){
    const e=fixture();patch(e);assert.throws(()=>policy(e,['R2']))
  }
})

test('a bottom trial charges cross-face demand and retains its matched top control',()=>{
  const e=fixture(), copy=structuredClone(e.start), r=search(e,['R2'])
  assert.ok(r.bottom.after.treeMm<r.before.treeMm)
  assert.equal(r.bottom.after.cross,2)
  assert.equal(r.top.after.cross,0)
  assert.equal(r.bottom.placements[0].side,'bottom')
  assert.deepEqual(e.start,copy)
  assert.deepEqual(r.bottom.placements[1],copy[1])
  assert.equal(r.bottom.after.treeMm,r.top.after.treeMm)
  const forged=structuredClone(r.bottom.placements);forged[1].angle=90
  assert.throws(()=>review(e,forged,policy(e,['R2'])),/Frozen/)
})

test('an unscored high-fanout pin excludes the resistor from active search',()=>{
  const e=fixture()
  const pins=Array.from({length:23},(_,i)=>({ref:'U1',pin:String(i+3),net:'M',mountType:'smt'}))
  e.ipc.push(...pins)
  assert.throws(()=>policy(e,['R2']),/R2/)
})

test('space atlas separates through blocks and reports per-package sample counts',async()=>{
  const {atlas}=await import('../experiments/placement-v44.mjs')
  assert.equal(typeof atlas,'function')
  const e=fixture(); e.manual[1].mountType='through'
  const a=atlas(e,['R2'],50)
  assert.equal(a.layers.shared.length,1)
  assert.equal(a.layers.top.length,1)
  assert.equal(a.layers.bottom.length,1)
  assert.equal(a.samples[0].angles.length,4)
  assert.ok(a.samples[0].angles[0].bottom<a.samples[0].angles[0].top)
})

test('fixed-origin probe scenarios stay separate from placement authority',async()=>{
  const {scenario}=await import('../experiments/placement-v44.mjs')
  const e=fixture();e.model.parts.get('R2').group.role='test_point'
  assert.equal(typeof scenario,'function')
  const r=scenario(e,'R2')
  assert.equal(r.after.cross,2)
  assert.equal(r.after.travelMm,0)
  assert.equal(r.eligible,false)
  assert.throws(()=>policy(e,['R2']))
  assert.equal(e.start[0].side,'top')
})

test('a top control dominates identical projected results with extra cross edges',async()=>{
  const {decision}=await import('../experiments/placement-v44.mjs')
  const e=fixture(),r=search(e,['R2'])
  assert.equal(typeof decision,'function')
  assert.equal(decision(r),'top')
  assert.equal(decision({...r,top:null,bottom:null}),'baseline')
  assert.equal(decision({...r,top:null}),'review')
  assert.equal(decision({...r,bottom:{after:{...r.bottom.after,treeMm:0}}}),'review')
})
