import test from 'node:test'
import assert from 'node:assert/strict'
import {modulesFor,matrixFor} from '../experiments/placement-v5.mjs'

function example(){
  const groups=[['U1','anchor',['U2']],['U2','anchor',['U1']],['U3','anchor',[]],['R1','strong',['U1']],
    ['R2','weak',['U3']],['C1','shared',['U1','U2']],['TP1','unresolved',[]],['J3','unresolved',[]]]
    .map(([refdes,relation,anchors])=>({refdes,relation,anchors,anchorCount:anchors.length,role:refdes==='TP1'?'test_point':'other',
      issues:refdes==='J3'?['conflict']:[],hint:refdes==='C1'?'U1':null,reason:refdes==='TP1'?'independent_constraint':'fixture'}))
  const pins=[]
  for(const [net,refs] of [['BUS',['U1','U1','R1','U2','U3','TP1']],['GND',['U1','U2','U3','C1']],
    ['N2',['R2','U2']],['N3',['R2','U3']],['X',['U1','C1']],['Y',['C1','U2']],['N/C',['J3']]]){
    for(const ref of refs)pins.push({ref,pin:String(pins.length+1),net})
  }
  return {groups,pins}
}

test('shared hints and reciprocal anchor links do not create exclusive assignments',()=>{
  const {groups,pins}=example(),m=modulesFor(groups,pins)
  assert.deepEqual(m.modules.map(x=>x.core),[['U1','R1'],['U2'],['U3']])
  assert.deepEqual(m.modules[2].weak,['R2'])
  assert.deepEqual(m.modules[0].shared,['C1'])
  assert.equal(m.owners.C1,undefined)
  assert.deepEqual(m.independent,['TP1']);assert.deepEqual(m.unresolved,['J3'])
  assert.equal(m.records.length,groups.length)
})

test('duplicates, truncated anchors, orphan pins and unsupported strong links fail closed',()=>{
  const {groups,pins}=example()
  assert.throws(()=>modulesFor([...groups,groups[0]],pins))
  assert.throws(()=>modulesFor(groups,[...pins,pins[0]]))
  assert.throws(()=>modulesFor(groups,[...pins,{ref:'X',pin:'1',net:'BUS'}]))
  assert.throws(()=>modulesFor(groups,pins.filter(p=>p.ref!=='R1')))
  assert.throws(()=>modulesFor(groups,pins.map(p=>p.ref==='R1'?{...p,net:'Z'}:p)))
  assert.throws(()=>modulesFor(groups.with(5,{...groups[5],anchorCount:3}),pins))
})

test('each local net contributes one unit across module pairs regardless of repeated pins',()=>{
  const {groups,pins}=example(),m=modulesFor(groups,pins),core=matrixFor(m,false),wide=matrixFor(m,true)
  assert.equal(core.pairs.length,3)
  assert.equal(core.pairs[0].weight,1/3)
  assert.deepEqual(core.pairs[0].local,['BUS'])
  assert.deepEqual(core.pairs[0].rails,['GND'])
  assert.equal(core.pairs.reduce((s,p)=>s+p.weight,0),1)
  assert.equal(wide.pairs.reduce((s,p)=>s+p.weight,0),2)
  assert.deepEqual(wide.pairs[2].local,['BUS','N2'])
  assert.deepEqual(matrixFor(modulesFor(groups.toReversed(),pins.toReversed()),true),wide)
})

test('a shared two-terminal part is evidence, never a short across distinct nets',()=>{
  const {groups,pins}=example()
  const m=modulesFor(groups,pins.filter(p=>p.ref!=='C1'||p.net!=='GND'))
  const pair=matrixFor(m,false).pairs[0]
  assert.deepEqual(pair.bridges,[{ref:'C1',left:'X',right:'Y'}])
  assert.deepEqual(pair.local,['BUS'])
  assert.equal(pair.weight,1/3)
  assert.deepEqual(matrixFor(modulesFor(groups,pins),false).pairs[0].bridges,[])
  const extra=pins.filter(p=>p.ref!=='C1'||p.net!=='GND').concat({ref:'C1',pin:'99',net:'X'})
  assert.deepEqual(matrixFor(modulesFor(groups,extra),false).pairs[0].bridges,[])
})

test('all MST edges partition once and spatial measurements use physical pads, not origins',async()=>{
  const {spatial}=await import('../experiments/placement-v5.mjs')
  const {groups,pins}=example(),m=modulesFor(groups,pins)
  const ps=groups.map((g,i)=>({ref:g.refdes,x:i*100,y:0,angle:0,side:'top'}))
  const {createProxy}=await import('../experiments/placement-v3-review.mjs')
  const proxy=createProxy(pins.map(p=>({...p,x:ps.find(q=>q.ref===p.ref).x+(p.ref==='U1'?10:0),y:0})),new Map(ps.map(p=>[p.ref,p])))
  const trace=proxy(ps,{segments:true,trace:true})
  assert.equal(typeof spatial,'function')
  const s=spatial(m,ps,trace)
  assert.equal(s.pairs[0].direct[0].mm,90*.0254)
  assert.equal(Object.values(s.edgeClasses).reduce((n,c)=>n+c.count,0),trace.edges)
  assert.equal(Object.values(s.outside).reduce((n,c)=>n+c.count,0),s.edgeClasses.outside.count)
  assert.throws(()=>spatial(m,ps.slice(1),trace))
  assert.deepEqual(spatial(m,ps.toReversed(),trace),s)
})
