import test from 'node:test'
import assert from 'node:assert/strict'
import {closure,frontier,proposals,swap,quality} from '../experiments/placement-v56.mjs'
import {pose} from '../experiments/placement-solver.mjs'

function fixture(){
  const parts=new Map(['TP1','TP2','TP3','TP4'].map(ref=>[ref,{ref,locked:false,footprint:'R0_3MM_PAD',group:{role:'test_point',issues:[]},box:[-5,-5,5,5]}]))
  const start=[...parts.values()].map((p,i)=>pose(p,100+i*80,100,0))
  const ipc=start.map((p,i)=>({ref:p.ref,pin:'1',mountType:'smt',net:i%2?'B':'A'}))
  return {model:{parts,rules:{gap:15}},start,ipc}
}

test('a transplant includes transitive collisions and fails closed at a frozen blocker',()=>{
  const {start,model}=fixture(), next=[start[1],start[2],start[0],start[3]].map((p,i)=>({...p,ref:start[i].ref}))
  assert.deepEqual(closure(start,next,['TP1'],['TP1','TP2','TP3'],model.rules.gap),['TP1','TP2','TP3'])
  assert.equal(closure(start,next,['TP1'],['TP1','TP2'],model.rules.gap),null)
})

test('probe proposals keep sites, exclude locks and respect the original direction',()=>{
  const e=fixture();e.model.parts.get('TP3').locked=true
  const source=structuredClone(e.start), ps=swap(e,e.start,['TP1','TP2'])
  assert.deepEqual(ps.map(p=>p.x),[180,100,260,340])
  assert.deepEqual(source,e.start)
  assert.throws(()=>swap(e,e.start,['TP1','TP3']))
  assert.throws(()=>swap(e,e.start,['TP1','TP1']))
  assert.ok(proposals(e,e.start).every(pair=>!pair.includes('TP3')))
  assert.deepEqual(proposals(e,e.start),[['TP1','TP2'],['TP1','TP4']])
})

test('shortlist uses the actual offset and excludes one-sided net regressions before scoring',async()=>{
  const {shortlist}=await import('../experiments/placement-v56.mjs')
  const e=fixture(),pins=e.ipc.map((p,i)=>({...p,point:[e.start[i].x+(i===0?5:0),100]}))
  assert.equal(typeof shortlist,'function')
  const rows=shortlist(e,e.start,pins)
  assert.deepEqual(rows.map(r=>r.refs),[['TP2','TP3'],['TP1','TP4']])
  assert.equal(rows[0].gain,160*.0254)
})

test('dominated options drop without discarding distinct length and movement tradeoffs',()=>{
  const a={crossings:2,treeMm:8,peak:1,p95:.5,travelMm:20,maxCell:3,maxWindow:4},b={...a,treeMm:10,travelMm:2},c={...a,treeMm:11}
  assert.deepEqual(frontier([a,b,c]),[a,b])
  assert.deepEqual(frontier([c,b,a]),[a,b])
  assert.ok(quality(a,{...a,peak:2},'congestion')>quality(a,a,'congestion'))
  assert.ok(quality(a,{...a,travelMm:40},'stable')>quality(a,a,'stable'))
})

test('selection rejects local wins with a longer net or peak and permits no-op fallback',async()=>{
  const {select}=await import('../experiments/placement-v56.mjs')
  const base={crossings:20,treeMm:100,maxCell:5,maxWindow:10,peak:2,p95:1,aligned:10,probeRows:8,ground:100,windows:[9],centers:[4],outputs:[60],channels:[40],paired:[1],lengths:{a:40,b:60},travelMm:0}
  const bad=[{...base,crossings:10,peak:3},{...base,crossings:8,lengths:{a:41,b:59}}]
  assert.equal(typeof select,'function')
  assert.equal(select(base,base,bad,'balanced'),null)
  const good={...base,crossings:18,travelMm:2}
  assert.equal(select(base,base,[...bad,good],'balanced'),good)
  assert.equal(select(base,good,[{...base,crossings:19}],'balanced'),null)
})

test('a robust option cannot trade a coarser hotspot for fewer total intersections',async()=>{
  const {scaleSafe}=await import('../experiments/placement-v56.mjs')
  assert.equal(typeof scaleSafe,'function')
  const a=[{step:1.25,maxCell:6,peak:3,p95:1},{step:5,maxCell:17,peak:2,p95:.8}]
  assert.ok(scaleSafe(a,a))
  for(const change of [{maxCell:18},{peak:2.01},{p95:.81},{step:2.5}])assert.ok(!scaleSafe(a,[a[0],{...a[1],...change}]))
  assert.ok(!scaleSafe(a,a.slice(1)))
})
