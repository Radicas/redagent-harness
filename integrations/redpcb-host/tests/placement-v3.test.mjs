import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluate } from '../experiments/placement-solver.mjs'
import { optimizePlacement } from '../experiments/placement-v3.mjs'

function fixture(){
 const box=[-50,-12,30,18],parts=new Map([
  ['U1',{ref:'U1',box,footprint:'IC',area:2400,group:{role:'ic_or_module',relation:'anchor',family:1,anchors:[]},pads:[],nets:new Set(),links:[]}],
  ['U2',{ref:'U2',box,footprint:'IC',area:2400,group:{role:'ic_or_module',relation:'anchor',family:1,anchors:[]},pads:[],nets:new Set(),links:[]}],
  ['C1',{ref:'C1',box,footprint:'C',area:1000,group:{role:'capacitor',relation:'strong',family:1,anchors:['U1'],hint:'U1'},pads:[],nets:new Set(),links:[]}],
  ['C2',{ref:'C2',box,footprint:'C',area:1000,group:{role:'capacitor',relation:'strong',family:1,anchors:['U2'],hint:'U2'},pads:[],nets:new Set(),links:[]}],
 ])
 const nets=new Map([['N1',[]],['N2',[]],['N3',[]]])
 const links=[['U1','C1'],['U2','C2']]
 for(const [ref,p] of parts){const net=ref==='U1'?'N1':ref==='C1'?'N2':ref==='U2'?'N3':'N1',point=ref.startsWith('C')?[25,0]:[0,0];p.nets.add(net);p.pads.push({net,point});nets.get(net).push({ref,point,net})}
 for(const [a,b] of links){parts.get(a).links.push({a,b,weight:10});parts.get(b).links.push({a,b,weight:10})}
 return {frame:[0,0,600,400],parts,nets,links:[],obstacles:[],rules:{gap:5,edge:20,grid:10,passes:2}}
}

test('an existing alignment bonus cannot mask a shorter C1–U1 connection',()=>{
 const model=fixture(),input=[
  {ref:'U1',x:100,y:150,angle:0,side:'top'}, {ref:'U2',x:400,y:150,angle:0,side:'top'},
  {ref:'C1',x:400,y:350,angle:0,side:'top'}, {ref:'C2',x:100,y:250,angle:0,side:'top'},
 ]
 const snapshot=structuredClone({model,input})
 const options={passes:1,step:20,alignTol:240,refs:['C1']}
 assert.deepEqual(evaluate(model,input).violations,[])
 const result=optimizePlacement(model,input,options)
 assert.ok(result.after.electrical<result.before.electrical,JSON.stringify(result.history))
 assert.deepEqual([result.before.alignedCount,result.after.alignedCount],[2,2])
 assert.deepEqual(evaluate(model,result.placements).violations,[])
 assert.deepEqual(result.history,[result.before.objective,result.after.objective])
 assert.ok(result.history[1]<result.history[0])
 assert.deepEqual(result.placements.filter(p=>p.ref!=='C1'),input.filter(p=>p.ref!=='C1'))
 const reversed={...model,parts:new Map([...model.parts].reverse()),nets:new Map([...model.nets].reverse())}
 assert.deepEqual(optimizePlacement(reversed,input,options),result)
 assert.deepEqual({model,input},snapshot)
})

test('local passes align two capacitors without increasing the objective',()=>{
 const model=fixture(),initial=[
  {ref:'U1',x:100,y:150,angle:0,side:'top'}, {ref:'U2',x:400,y:150,angle:0,side:'top'},
  {ref:'C1',x:400,y:290,angle:0,side:'top'}, {ref:'C2',x:100,y:250,angle:0,side:'top'},
 ]
 const before=evaluate(model,initial),result=optimizePlacement(model,initial,{passes:3,step:40,alignTol:15})
 assert.deepEqual(before.violations,[])
 assert.deepEqual(result.after.violations,[])
 assert.ok(result.after.objective < result.before.objective)
 assert.deepEqual([result.before.alignedCount,result.after.alignedCount],[0,2])
 assert.ok(result.history.every((v,i)=>!i||v<=result.history[i-1]+1e-7))
})

test('invalid, missing, locked and infeasible records reject without source mutation',()=>{
 const model=fixture(),input=[...model.parts.values()].map((p,i)=>({ref:p.ref,x:100+i*100,y:150,angle:0,side:'top'})),copy=structuredClone([...model.parts.values()])
 assert.deepEqual(evaluate(model,input).violations,[])
 const options={passes:1,step:10,alignTol:10}
 assert.throws(()=>optimizePlacement(model,input.with(0,input[1]),options))
 assert.throws(()=>optimizePlacement(model,input.with(0,{...input[0],x:0}),options))
 assert.throws(()=>optimizePlacement(model,input.slice(1),{passes:1,step:10,alignTol:10}))
 assert.deepEqual([...model.parts.values()],copy)
 model.parts.get('U1').locked=true
 assert.throws(()=>optimizePlacement(model,input,{passes:1,step:10,alignTol:10}))
})

test('the same weighted crossing penalty applies even when only the proxy improves',()=>{
 const model=fixture(),input=[{ref:'U1',x:100,y:150,angle:0,side:'top'},{ref:'U2',x:400,y:150,angle:0,side:'top'},
  {ref:'C1',x:400,y:250,angle:0,side:'top'},{ref:'C2',x:100,y:250,angle:0,side:'top'}]
 const options={passes:1,step:10,alignTol:15,routeWeight:10,refs:['U2']}
 const proxyFor=ps=>({crossings:ps.find(p=>p.ref==='U2').x>400?1:2,pairCrossings:0})
 const result=optimizePlacement(model,input,{...options,proxyFor})
 assert.deepEqual([result.before.crossings,result.after.crossings],[2,1])
 for(const m of [result.before,result.after]){
  assert.equal(m.objective,m.score+m.electrical*.2+m.crossings*300-m.alignedCount*1800)
 }
 assert.ok(result.after.objective<result.before.objective)
 assert.throws(()=>optimizePlacement(model,input,options),/proxyFor/)
})

test('IPC pad centers preserve net membership across bottom mirroring and rotation',async()=>{
 const {createProxy}=await import('../experiments/placement-v3-review.mjs')
 const base=['A','B','C','D'].map(ref=>({ref,x:0,y:0,angle:0,side:'top'}))
 base[0].side='bottom'
 const pads=[[2,0],[0,2],[-2,0],[2,0]].map(([x,y],i)=>({ref:base[i].ref,pin:'1',net:i<2?'N1':'N2',x,y}))
 const origin=new Map(base.map(p=>[p.ref,p]))
 const proxyFor=createProxy(pads,origin)
 const result=proxyFor(base.with(0,{...base[0],angle:90,side:'top'}))
 assert.deepEqual([result.edges,result.crossings,result.pairCrossings,result.treeMil],[2,1,1,8])
 assert.throws(()=>createProxy([...pads,pads[0]],origin),/duplicate/i)
 assert.throws(()=>proxyFor(base.slice(1)),/missing/i)
})
