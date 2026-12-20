import test from 'node:test'
import assert from 'node:assert/strict'
import { solve, evaluate, extract } from '../experiments/placement-solver.mjs'

const source = () => ({ units: 'mils', accuracy: 1, loops: [[[0,0,800,0,0,0,0],[800,0,800,500,0,0,0],[800,500,0,500,0,0,0],[0,500,0,0,0,0,0]]],
  components: ['U1','R1','C1'].map((name,i) => ({name, position:[i*100,700], rotation:0, footprint:'demo', side:'top', locked:false})),
  shapes: [0,100,200].map(x => ({subclass:'PACKAGE GEOMETRY/PLACE_BOUND_TOP',bbox:[[x-20,670],[x+50,730]]})),
  pins: ['U1','R1','C1'].map((refdes,i)=>({refdes, net:'A', bbox:[[100*i-5,695],[100*i+5,705]]})) })
const groups = ['U1','R1','C1'].map((refdes,i)=>({refdes,role:i?'resistor':'ic_or_module',relation:i?'strong':'anchor',anchors:i?['U1']:[],hint:i?'U1':null}))
const rules = {gap:12,edge:20,grid:40,passes:2}

test('placement is reproducible, avoids copper and never increases the objective',()=>{
  const board=source()
  board.shapes.push({subclass:'ETCH/TOP',bbox:[[250,100],[550,400]]})
  const data=extract(board,groups,rules), result=solve(data)
  assert.deepEqual(result,solve(data))
  assert.equal(result.final.violations.length,0)
  assert.ok(result.final.score<=result.initial.score)
  assert.equal(result.placements.length,3)
  assert.equal(board.components[0].position[1],700)
  const bad=result.placements.map(p=>({...p,x:400,y:250}))
  assert.ok(evaluate(data,bad).violations.some(x=>x.kind==='overlap'))
  assert.ok(evaluate(data,bad).violations.some(x=>x.kind==='obstacle'))
  assert.throws(()=>evaluate(data,bad.slice(1)))
})

test('unsupported geometry, locks, ambiguous bounds and insufficient space fail closed',()=>{
  for(const change of [b=>b.loops.push(b.loops[0]),b=>b.loops[0][0][4]=30,b=>b.components[0].locked=true,b=>b.shapes.push(b.shapes[0]),b=>b.components[0].side='bottom']){
    const b=source();change(b);assert.throws(()=>extract(b,groups,rules))
  }
  assert.throws(()=>solve(extract(source(),groups,{...rules,edge:245})))
})
