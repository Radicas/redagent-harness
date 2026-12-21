import assert from 'node:assert/strict'
import test from 'node:test'
import {pose,padXY,evaluate} from '../experiments/placement-solver.mjs'
import {createProxy} from '../experiments/placement-v3-review.mjs'

function fixture(){
  const parts=new Map(['A','B'].map(ref=>[ref,{ref,box:[-30,-10,10,20],locked:false}]))
  const model={parts,frame:[0,0,300,300],rules:{gap:5,edge:10},obstacles:[],nets:new Map(),links:[]}
  const start=['A','B'].map((ref,i)=>({ref,x:100+100*i,y:100,side:'top',angle:0}))
  const rules=new Map(start.map(p=>[p.ref,{mountType:'smt',allowProjection:true,flipAllowed:true,allowedSides:['top','bottom']}]))
  const options={mode:'dual_side',start,rules}
  const next=[start[0],{...start[1],x:100,side:'bottom'}]
  return {model,start,options,next}
}

test('asymmetric bottom envelope and pad mirror about the origin before orthogonal rotation',()=>{
  const part=fixture().model.parts.get('A')
  const boxes=[[90,90,130,120],[80,90,110,130],[70,80,110,110],[90,70,120,110]]
  const points=[[93,103],[97,93],[107,97],[103,107]]
  for (const [i,a] of [0,90,180,270].entries()) {
    const p=pose(part,100,100,a,'bottom')
    assert.deepEqual(p.box,boxes[i]); assert.deepEqual(padXY({point:[7,3]},p),points[i])
  }
})

test('only explicitly approved opposing SMT projections can overlap',()=>{
  const {model,next,options,start}=fixture()
  assert.deepEqual(evaluate(model,start),evaluate(model,start,{...options,mode:'top_only'}))
  assert.throws(()=>evaluate(model,next))
  assert.deepEqual(evaluate(model,next,options).violations,[])
  for(const side of ['top','bottom']) assert.equal(evaluate(model,next.map(p=>({...p,side})),options).violations[0].kind,'overlap')
  for(const mountType of ['through','mechanical','unknown',undefined]){
    options.rules.get('A').mountType=mountType
    assert.equal(evaluate(model,next,options).violations[0].kind,'overlap')
  }
  options.rules.get('A').mountType='smt'; delete options.rules.get('A').allowProjection
  assert.equal(evaluate(model,next,options).violations[0].kind,'overlap')
})

test('missing permissions, locks, invalid sides and invalid modes fail closed',()=>{
  for (const patch of [{fixedSide:true},{flipAllowed:false},{allowedSides:['top']},{mountType:'unknown'}]) {
    const {model,next,options}=fixture()
    Object.assign(options.rules.get('B'),patch)
    assert.throws(()=>evaluate(model,next,options))
  }
  const {model,next,options,start}=fixture()
  assert.throws(()=>evaluate(model,next,{...options,mode:'fixed_side'}))
  assert.throws(()=>evaluate(model,start,{...options,mode:'auto'}))
  assert.throws(()=>evaluate(model,next,{...options,rules:new Map()}))
  assert.throws(()=>pose(model.parts.get('A'),100,100,0,'unknown'))
  model.parts.get('B').locked=true
  assert.throws(()=>evaluate(model,next,options))
})

test('obstacles default to both sides and through parts cannot hide from an opposite obstacle',()=>{
  const {model,next,options}=fixture()
  const ps=[next[0],{...next[1],x:200}]
  for (const side of ['top','bottom','both',undefined]) {
    model.obstacles=[{side,box:[195,95,205,105]}]
    assert.equal(evaluate(model,ps,options).violations.length,side==='top'?0:1)
  }
  model.obstacles[0].side='top'
  options.start=ps; options.rules.get('B').mountType='through'
  assert.equal(evaluate(model,ps,options).violations[0].kind,'obstacle')
  assert.equal(evaluate(model,[ps[0],{...ps[1],x:5}],options).violations[0].kind,'edge')
})

test('IPC edge detail is opt-in and retains numbered endpoints',()=>{
  const {start}=fixture(),ipc=start.map(p=>({...p,pin:'1',net:'N'}))
  const proxy=createProxy(ipc,new Map(start.map(p=>[p.ref,p])))
  assert.equal(proxy(start).segments,undefined)
  const trace=proxy(start,{segments:true})
  assert.equal(trace.segments?.length,1)
  assert.equal(trace.segments[0].a.pin,'1')
})

test('opposite SMT contacts at equal XY still count; through endpoints are not forced vias',async()=>{
  const {splitEdges}=await import('../experiments/placement-v42.mjs')
  const {next}=fixture(), pins=next.map(p=>({...p,pin:'1',net:'N',mountType:'smt'}))
  const trace=createProxy(pins,new Map(next.map(p=>[p.ref,p])))(next,{segments:true,trace:true})
  assert.equal(trace.treeMil,0)
  const s=splitEdges(trace,pins,next)
  assert.equal(s.edgeCounts.cross,1)
  assert.equal(s.mixedSmtNets,1)
  assert.equal(s.mixedComponentNets,1)
  pins[1].mountType='through'
  const t=splitEdges(trace,pins,next)
  assert.equal(t.edgeCounts.through,1)
  assert.equal(t.edgeCounts.cross,0)
  assert.equal(t.mixedSmtNets,0)
  assert.throws(()=>splitEdges(trace,pins.slice(1),next))
  assert.throws(()=>splitEdges(trace,[...pins,pins[0]],next))
})

test('board-side IPC access must match the manual mirror flag',async()=>{
  const {contactType}=await import('../experiments/placement-v42.mjs')
  assert.equal(contactType('327','A04','bottom'),'smt')
  assert.equal(contactType('317','A00','bottom'),'through')
  assert.throws(()=>contactType('327','A01','bottom'))
  assert.throws(()=>contactType('327','A02','top'))
})

test('bottom-only and fixed-side preserve network spans and lock permissions',()=>{
  const {model,start,options}=fixture()
  model.nets.set('N',[{ref:'A',point:[7,3]},{ref:'B',point:[-4,3]}])
  const bottom=start.map(p=>({...p,side:'bottom'}))
  assert.equal(evaluate(model,start).hpwl,89)
  assert.equal(evaluate(model,bottom,{...options,mode:'bottom_only'}).hpwl,111)
  const fixed={...options,start:bottom,mode:'fixed_side'}
  assert.equal(evaluate(model,bottom,fixed).hpwl,111)
  assert.throws(()=>evaluate(model,start,fixed))
  assert.throws(()=>evaluate(model,start,{...options,mode:'bottom_only'}))
  assert.throws(()=>evaluate(model,bottom,{...options,mode:'top_only'}))
  assert.throws(()=>evaluate(model,bottom,{...options,start:[bottom[0],bottom[0]]}))
})

test('the two board faces share one viewing axis and labels are escaped',async()=>{
  const {sheet}=await import('../experiments/placement-v42.mjs')
  const {model,next}=fixture()
  const parts=next.map(p=>({...pose(model.parts.get(p.ref),p.x,p.y,p.angle,p.side),footprint:'R&1',role:'resistor',mountType:'smt'}))
  assert.equal(typeof sheet,'function')
  const svg=sheet({parts,faces:{top:{count:1},bottom:{count:1}},mixedSmtNets:1,edgeCounts:{cross:1,through:0}},[])
  assert.equal(svg.match(/R&amp;1/g).length,2)
  assert.doesNotMatch(svg,/NaN|undefined|scale\(-1/)
})

test('a test-only opposite endpoint does not count as a mixed non-test net',async()=>{
  const {describe}=await import('../experiments/placement-v42.mjs')
  const {model,next}=fixture()
  for (const p of model.parts.values()) Object.assign(p,{area:1200,group:{role:p.ref==='B'?'test_point':'resistor'}})
  const pins=next.map(p=>({...p,pin:'1',net:'N',mountType:'smt'}))
  const r=describe(model,next,pins,createProxy(pins,new Map(next.map(p=>[p.ref,p]))))
  assert.equal(r.mixedSmtNets,1)
  assert.equal(r.nonTestMixedSmtNets,0)
  assert.equal(r.testCrossEdges,1)
  assert.equal(r.faces.bottom.nonTestAreaMm2,0)
})
