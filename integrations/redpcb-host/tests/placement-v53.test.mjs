import assert from 'node:assert/strict'
import test from 'node:test'
import {pose,evaluate} from '../experiments/placement-solver.mjs'
import {regions,translate,choose,validate} from '../experiments/placement-v53.mjs'

function fixture(){
  const refs=['U3','C31','U4','C32','J1']
  const parts=new Map(refs.map(ref=>[ref,{ref,locked:false,box:[-8,-9,12,11]}]))
  const model={parts,frame:[0,0,500,500],rules:{gap:5,edge:10},obstacles:[{box:[78,255,125,286]}],nets:new Map(),links:[]}
  const start=refs.map((ref,i)=>pose(parts.get(ref),i===4?300:100+i%2*30,[100,100,60,60,420][i],0))
  return {model,start,refs:refs.slice(0,4)}
}

test('both channels vacate their prior envelopes atomically and keep their offsets',()=>{
  const e=fixture(),copy=structuredClone(e.start)
  const next=translate(e,0,40)
  assert.equal(next[2].y,100)
  assert.deepEqual(evaluate(e.model,next).violations,[])
  assert.deepEqual(next[4],copy[4]);assert.deepEqual(e.start,copy)
  validate(e,next)
  assert.throws(()=>validate(e,next.with(0,{...next[0],angle:90})))
  assert.throws(()=>validate(e,next.with(2,{...next[2],x:110})))
  assert.throws(()=>validate(e,next.with(4,{...next[4],x:301})))
  e.model.parts.get('C31').locked=true
  assert.throws(()=>translate(e,0,40))
})

test('sampled region excludes obstacles, board edges and collisions with fixed peers',()=>{
  const e=fixture(), candidates=regions(e)
  assert.ok(candidates.some(p=>p.legal))
  assert.ok(candidates.some(p=>!p.legal))
  for(const p of candidates){
    const next=translate(e,p.dx,p.dy)
    assert.equal(p.legal,!evaluate(e.model,next).violations.length)
    for(const i of [0,2])assert.ok(Math.hypot(next[i].x-300,next[i].y-420)<Math.hypot(e.start[i].x-300,e.start[i].y-420))
  }
  e.model.parts=new Map([...e.model.parts].reverse())
  assert.deepEqual(regions(e),candidates)
})

test('a local gain cannot buy output, global, large-net or alignment regressions',()=>{
  const base={crossings:10,treeMm:100,maxCell:4,maxWindow:5,peak:1,p95:.5,windows:[4],centers:[2],aligned:5,
    channels:[30,40],outputs:[15,20],ground:100,travelMm:0}
  const good={...base,channels:[20,24],treeMm:90,travelMm:2}
  assert.equal(choose(base,[good]),good)
  for(const patch of [{outputs:[16,18]},{ground:101},{aligned:4},{crossings:11},{channels:[31,20]},{treeMm:101},{peak:2}]){
    assert.equal(choose(base,[{...good,...patch}]),base)
  }
})
