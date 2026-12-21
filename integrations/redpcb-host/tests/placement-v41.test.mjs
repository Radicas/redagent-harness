import assert from 'node:assert/strict'
import test from 'node:test'
import {createProxy} from '../experiments/placement-v3-review.mjs'
import {pose,evaluate} from '../experiments/placement-solver.mjs'
import {refine} from '../experiments/placement-v4.mjs'

function fixture() {
  const parts=new Map(['R1','R2','U1','U2'].map(ref=>[ref,{ref,box:[-55,-55,55,55],area:12100,
    locked:false,pads:[],footprint:'R0603',group:{role:ref[0]==='R'?'resistor':'other',issues:[],relation:'strong',anchors:[]}}]))
  const model={parts,nets:new Map(),links:[],obstacles:[],frame:[440,440,700,700],rules:{gap:30,edge:5}}
  const input=[...parts.values()].map((p,i)=>pose(p,[500,640,640,500][i],i<2?500:640,0))
  const ipc=input.map(({x,y,ref},i)=>({x,y,ref,pin:'1',net:i%2?'B':'A'}))
  for (const p of ipc.slice(0,2)) ipc.push({...p,pin:'2',net:'single'+p.ref})
  const proxy=createProxy(ipc,new Map(input.map(p=>[p.ref,p])))
  return {model,input,proxy,ipc,manual:input}
}

test('a tightly packed crossing requires a simultaneous swap, not two individually legal moves',async()=>{
  const e=fixture(), base=refine(e), copy=structuredClone(e.input)
  assert.equal(base.after.crossings,1)
  assert.equal(evaluate(e.model,e.input.with(0,pose(e.model.parts.get('R1'),640,500,0))).violations[0].kind,'overlap')
  const {search}=await import('../experiments/placement-v41.mjs')
  const r=search(e,base)
  assert.equal(r.after.crossings,0)
  assert.deepEqual(r.moves.map(p=>p.ref).sort(),['R1','R2'])
  assert.equal(r.best.single,null)
  assert.deepEqual(e.input,copy)
  assert.deepEqual(r.placements.slice(2),copy.slice(2))
  assert.ok(r.counts.overlap>0)
  assert.equal(Object.values(r.counts).reduce((a,b)=>a+b,0),r.tried)
  assert.deepEqual(evaluate(e.model,r.placements).violations,[])
  assert.deepEqual(search({...e,model:{...e.model,parts:new Map([...e.model.parts].reverse())}},base),r)
})

test('a changed allowlist or stale V4 baseline cannot authorize a swap',async()=>{
  const {search}=await import('../experiments/placement-v41.mjs')
  const e=fixture(), base=refine(e)
  assert.throws(()=>search(e,{...base,refs:[...base.refs,'U1']}))
  assert.throws(()=>search(e,{...base,after:{...base.after,crossings:0}}))
  e.model.parts.get('R1').locked=true
  const locked=refine(e), r=search(e,locked)
  assert.deepEqual(r.moves,[])
  assert.deepEqual(r.placements,locked.placements)
})

test('audit distinguishes real removed pairs from shifted crossings and rejects a forged move',async()=>{
  const {search,audit}=await import('../experiments/placement-v41.mjs')
  const e=fixture(),base=refine(e),r=search(e,base)
  assert.equal(typeof audit,'function')
  const evidence=audit(e,base,r)
  assert.equal(evidence.removed.length,1)
  assert.equal(evidence.added.length,0)
  const changed=structuredClone(r)
  changed.placements[2].angle=180
  assert.throws(()=>audit(e,base,changed),/Frozen/)
})

test('a second disjoint step must pass the first step guards and use the original scale',async()=>{
  const {canFollow}=await import('../experiments/placement-v41.mjs')
  const baseline={crossings:10,maxCell:5,maxWindow:9,windows:[9],centers:[5],treeMm:100,peak:2,p95:1,aligned:2,travelMm:0}
  const first={...baseline,maxCell:3}, both={...first,crossings:9}
  assert.equal(typeof canFollow,'function')
  assert.ok(canFollow(baseline,first,both))
  assert.ok(!canFollow(baseline,first,{...both,maxCell:4}))
  assert.ok(!canFollow(baseline,first,first))
})
