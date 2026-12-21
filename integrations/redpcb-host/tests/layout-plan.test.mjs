import test from 'node:test'
import assert from 'node:assert/strict'
import { planLayout, verifyLayout, preview } from '../layout/index.js'

function fixture() {
  const box = (x,y) => [[x-1,y-.5],[x+1,y+.5]]
  const components = ['J9','R103','U20','Q5'].map((name,i) => {
    const x = [0,50,60,12][i], y = [5,5,6,8][i]
    return {name,position:[x,y],side:i===3?'bottom':'top',rotation:i===2?90:0,footprint:'A&B',
      bbox:box(x,y),locked:i===3,editable:i!==3,locatable:true}
  })
  const groups=components.map(({name},i)=>({refdes:name,role:['connector','resistor','ic_or_module','other'][i],
    anchors:i===1?['U20']:[],relation:i===1?'strong':'anchor',issues:[]}))
  const board={units:'millimeters',accuracy:2,designName:'test',components,nets:['N1'],
    loops:[[[-5,0,20,0,0,0,0],[20,0,20,15,0,0,0],[20,15,-5,15,0,0,0],[-5,15,-5,0,0,0]]],
    pins:components.map(({name,position:[x,y]})=>({refdes:name,net:'N1',bbox:[[x-.1,y-.1],[x+.1,y+.1]],locked:true})),
    shapes:components.map(({side,bbox})=>({subclass:'PACKAGE GEOMETRY/PLACE_BOUND_'+side.toUpperCase(),bbox}))}
  board.shapes.push({subclass:'ETCH/TOP',bbox:[[3,2],[7,12]]})
  return {board,groups,request:{mode:'full',gapMil:15,edgeMil:40}}
}

test('a generic board keeps locked and mechanical placements, avoids copper and produces a complete deterministic plan',async()=>{
  const {board,groups,request}=fixture(), copy=structuredClone(board)
  const result=await planLayout(board,groups,request)
  assert.equal(result.status,'verified',JSON.stringify(result))
  assert.equal(result.placements.length,4)
  assert.equal(result.fixedCount,2)
  assert.deepEqual(result.placements.filter(p=>p.fixed).map(p=>[p.ref,p.x,p.y,p.side]),[['J9',0,5,'top'],['Q5',12,8,'bottom']])
  assert.equal(result.changedCount,2)
  assert.ok(result.metrics.after<=result.metrics.initial)
  assert.equal(verifyLayout(board,groups,request,result.placements).status,'verified')
  for(const p of result.placements){assert.ok(p.box[2]<=2.619||p.box[0]>=7.381||p.box[3]<=1.619||p.box[1]>=12.381)}
  assert.deepEqual(board,copy)
  const reordered={...board,components:board.components.toReversed(),pins:board.pins.toReversed(),shapes:board.shapes.toReversed()}
  assert.deepEqual(await planLayout(reordered,groups.toReversed(),request),result)
  assert.match(preview(result),/A&amp;B/)
  assert.doesNotMatch(preview(result),/NaN|undefined|<script/)
})

test('no partial coordinates for missing access, ambiguous bounds, fixed conflicts, cutouts, cancelled work or infeasible geometry',async()=>{
  for(const [reason,mutate] of [
    ['component_access_unknown',b=>delete b.components[1].locked],
    ['ambiguous_place_bounds',b=>b.shapes.push(b.shapes[0])],
    ['fixed_outside',b=>b.components[1].locked=true],
    ['unsupported_outline',b=>b.loops.push(b.loops[0])],
    ['fixed_obstacle',b=>b.shapes.push({subclass:'KEEP',bbox:[[-5,0],[20,15]]})],
    ['invalid_component',b=>b.components[1].rotation=45],
    ['incomplete_inventory',b=>b.pins[0].refdes='missing'],
  ]){
    const {board,groups,request}=fixture();mutate(board)
    const result=await planLayout(board,groups,request)
    assert.equal(result.reason,reason,JSON.stringify(result));assert.equal(result.placements,undefined)
  }
  const {board,groups,request}=fixture()
  assert.equal((await planLayout(board,groups,request,()=>false)).reason,'cancelled_or_timed_out')
  assert.equal((await planLayout(board,groups,{...request,mode:'selection',refs:['R103']})).reason,'fixed_outside')
})

test('independent verification rejects stale boxes, duplicate references, forbidden motion and altered sides',async()=>{
  const {board,groups,request}=fixture(),result=await planLayout(board,groups,request)
  for(const change of [ps=>ps.pop(),ps=>ps[0]=ps[1],ps=>ps[0].x++,ps=>ps[2].side='bottom',ps=>ps[2].box=[0,0,1,1],ps=>ps[2].x=NaN]){
    const ps=structuredClone(result.placements);change(ps)
    assert.notEqual(verifyLayout(board,groups,request,ps).status,'verified')
  }
})
