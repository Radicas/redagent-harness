import test from 'node:test'
import assert from 'node:assert/strict'
import {pose,evaluate} from '../experiments/placement-solver.mjs'
import {plan,verify,assign,eligible,matchProbes} from '../experiments/placement-v55.mjs'

function fixture(){
  const parts=new Map(), start=[], manual=[], ipc=[]
  for(const [ref,x,y,role,footprint] of [['J1',100,200,'connector','HEADER'],['R3',850,200,'resistor','R0603'],['R4',780,200,'resistor','R0603'],['H1',200,200,'mounting_hole','HOLE']]){
    const part={ref,locked:false,footprint,box:[-20,-10,20,10],area:800,group:{role,relation:ref.startsWith('R')?'strong':'anchor',issues:[],anchors:ref.startsWith('R')?['J1']:[]}}
    parts.set(ref,part);start.push(pose(part,x,y,0));manual.push({ref,footprint,mountType:ref==='H1'?'through':'smt'})
    for(const pin of ['1','2'])ipc.push({ref,pin,net:ref==='H1'?'N/C':'N'+pin,point:[x+(pin==='1'?10:-10),y],mountType:ref==='H1'?'through':'smt'})
  }
  return {start,manual,ipc,model:{parts,nets:new Map(),links:[],frame:[0,0,1000,500],rules:{gap:10,edge:30},obstacles:[{box:[120,220,300,300]}]},
    proxy:ps=>({pads:ipc.filter(p=>p.net!=='N/C').map(p=>{const t=ps.find(q=>q.ref===p.ref);return {...p,point:[t.x+(p.pin==='1'?10:-10),t.y]}}),largePads:[]})}
}

test('global reseeding brings two distant passives near a frozen connector without retaining their old sites',()=>{
  const e=fixture(), copy=structuredClone(e.start),r=plan(e)
  assert.ok(r.placements[1].x<400 && r.placements[2].x<400)
  assert.deepEqual(evaluate(e.model,r.placements).violations,[])
  assert.deepEqual(r.placements[0],copy[0]);assert.deepEqual(r.placements[3],copy[3]);assert.deepEqual(e.start,copy)
  assert.deepEqual(plan({...e,model:{...e.model,parts:new Map([...e.model.parts].reverse())}}),r)
  verify(e,r.placements,false)
  const forged=structuredClone(r.placements);forged[0].angle=180
  assert.throws(()=>verify(e,forged,false))
})

test('locked, conflicting, through and unresolved parts are excluded even with a matching package',()=>{
  const e=fixture()
  assert.deepEqual(eligible(e),['R3','R4'])
  for(const patch of [p=>p.locked=true,p=>p.group.issues=['conflict'],p=>p.group.relation='unresolved',p=>p.group.role='fuse',p=>p.locked=undefined]){
    const f=fixture();patch(f.model.parts.get('R3'));assert.deepEqual(eligible(f),['R4'])
  }
  e.manual[1].mountType='through';assert.deepEqual(eligible(e),['R4'])
})

test('probe assignment is one-to-one and beats a greedy nearest-site conflict',()=>{
  assert.deepEqual(assign([[1,2,20],[1,10,20],[20,20,0]]),[1,0,2])
  assert.throws(()=>assign([[1],[1]]))
  assert.throws(()=>assign([[NaN]]))
})

test('a full frame rejects a partial placement rather than publishing a subset',()=>{
  const e=fixture();e.model.obstacles.push({box:[0,0,1000,500]})
  assert.throws(()=>plan(e))
})

test('swapping equivalent test sites preserves the site set and excludes frozen test contacts',()=>{
  const e=fixture()
  e.ipc=[]
  for(const [ref,x,net] of [['TP1',800,'J'],['TP2',120,'R'],['TP3',500,'J']]){
    const p={ref,locked:ref==='TP3',footprint:'R0_3MM_PAD',box:[-5,-5,5,5],group:{role:'test_point',issues:[]}}
    e.model.parts.set(ref,p);e.start.push(pose(p,x,320,0));e.ipc.push({ref,net,pin:'1',mountType:'smt'})
  }
  e.proxy=()=>({pads:[...e.ipc.map((p,i)=>({...p,point:[e.start[i+4].x,320]})),{ref:'J1',net:'J',point:[100,200]},{ref:'R3',net:'R',point:[850,200]}]})
  const ps=matchProbes(e,e.start)
  assert.deepEqual(ps.slice(-3).map(p=>p.x),[120,800,500])
  const centered=e.proxy
  e.proxy=()=>{
    const t=centered()
    t.pads[0].point[1]-=.05
    return t
  }
  assert.deepEqual(matchProbes(e,e.start),ps)
  assert.throws(()=>verify(e,ps,false))
  assert.throws(()=>verify(e,ps.with(4,pose(e.model.parts.get('TP1'),300,320,0)),true))
})

test('a shorter global tree with one longer net stays diagnostic only',async()=>{
  const {gate}=await import('../experiments/placement-v55.mjs')
  const a={crossings:4,treeMm:40,peak:1,p95:.5,maxCell:3,maxWindow:4,aligned:4,windows:[4],centers:[3],probeRows:8,ground:11,channels:[8,9],outputs:[9,12],paired:[5],lengths:{A:10,B:30}}
  const b={...a,crossings:3,treeMm:35,lengths:{A:11,B:24}}
  assert.equal(typeof gate,'function')
  assert.deepEqual(gate(a,b).longer,['A'])
  assert.equal(gate(a,b).accepted,false)
  assert.ok(gate(a,{...b,lengths:{A:9,B:26}}).accepted)
  assert.equal(gate(a,a).accepted,false)
})
