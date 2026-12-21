/** Bounded top-side scenarios for the Power fixture. Connectivity is undirected. */
import assert from 'node:assert/strict'
import {pose,evaluate} from './placement-solver.mjs'
import {space} from './placement-v44.mjs'
import {regression} from './placement-v4.mjs'
import {assess} from './placement-v53.mjs'

const nets={
  PULSE_SIG:'J1.24 R7.2 TP21.1', N418004:'R7.1 C31.1 U3.1 TP39.1',
  N16414639:'DZ2.2 TP40.1 U3.6 F2.1', PULSE_OUT:'J3.6 J3.5 DZ2.1 R40.2 TP22.1 U3.4',
  CHECK_SIG:'J1.22 R8.2 TP23.1', N16415047:'R8.1 C32.1 U4.1 TP41.1',
  N16415007:'DZ3.2 F3.1 U4.6 TP42.1', CHECK_OUT:'J3.7 J3.8 DZ3.1 R41.2 TP24.1 U4.4',
  N424628:'R13.2 R12.1 C33.1 TP44.1', NRESET:'J2.9 R13.1 TP25.1', N418915:'R11.2 R12.2 U5.4 TP45.1'
}
const probeRefs=['TP21','TP39','TP40','TP22','TP23','TP41','TP42','TP24','TP44']
const rcRefs=['R7','C31','R40','R8','C32','R41','R12','R13']
const pos=(ps,ref)=>ps.find(p=>p.ref===ref)
const distance=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y)
const probes=(e,ps)=>ps.filter(p=>e.model.parts.get(p.ref).group.role==='test_point')
const same=(p,q)=>p.x===q.x && p.y===q.y && p.angle===q.angle && p.side===q.side

/** Require exact pin membership, including multiple pins of the same device. */
export function chain(ipc,net,expected){
  const pins=ipc.filter(p=>p.net===net).map(p=>`${p.ref}.${p.pin}`).sort()
  assert.deepEqual(pins,expected.toSorted(),net)
  assert.equal(new Set(pins).size,pins.length)
  return pins
}

/** Confirm the fixed study's input, output and adjacent networks before evaluating any trial. */
export function chains(e){
  return Object.fromEntries(Object.entries(nets).map(([net,ids])=>[net,chain(e.ipc,net,ids.split(' '))]))
}

/** Only listed, unlocked and unambiguous SMT devices can participate in these offline scenarios. */
export function authorize(e,ref){
  const part=e.model.parts.get(ref), g=part?.group, m=pos(e.manual,ref), pins=e.ipc.filter(p=>p.ref===ref)
  assert.ok(part?.locked===false && g.issues?.length===0 && m?.mountType==='smt' && pos(e.start,ref)?.side==='top',ref)
  assert.ok(pins.every(p=>p.mountType==='smt' && (nets[p.net]?.split(' ').includes(`${ref}.${p.pin}`) ||
    (['C31','C32'].includes(ref)&&p.net==='GND_POWER') || (['R40','R41'].includes(ref)&&p.net==='GND_IN'))),ref)
  if(probeRefs.includes(ref)){
    assert.ok(pins.length===1 && m.side==='bottom' && g.role==='test_point' && g.reason==='independent_constraint' && part.footprint==='R0_3MM_PAD',ref)
  }else{
    const cap=ref.startsWith('C')
    assert.ok(rcRefs.includes(ref) && pins.length===2 && pins[0].net!==pins[1].net && part.footprint===(cap?'C0603':'R0603') &&
      g.role===(cap?'capacitor':'resistor') && ['strong','weak','shared'].includes(g.relation),ref)
  }
}

/** Keep the original probe rows, preserve orientation and check all probes, not just the movable subset. */
export function probeSites(e,ps,ref){
  authorize(e,ref)
  assert.ok(probeRefs.includes(ref))
  const old=pos(e.start,ref), fixed=probes(e,ps).filter(p=>p.ref!==ref)
  const fits=space(e.model,ps,{rules:new Map()},ref,'top',old.angle), result=[]
  for(const y of [...new Set(probes(e,e.start).map(p=>p.y))].sort((a,b)=>a-b)){
    if(y!==pos(ps,ref).y && !fixed.some(p=>p.y===pos(ps,ref).y))continue
    for(let x=80;x<e.model.frame[2];x+=80){
      if(!fits(x,y) || fixed.some(p=>distance(p,{x,y})<80))continue
      const q=pose(e.model.parts.get(ref),x,y,old.angle)
      if(!same(q,old))result.push(q)
    }
  }
  return result
}

/** Include the large-net pad rather than treating a constant ground span as local evidence. */
export function measureTrial(e,ps){
  const trace=e.proxy(ps,{trace:true,large:true}),pads=[...trace.pads,...trace.largePads]
  const paired=e.links.flatMap(({core:[ic,cap]})=>{
    const pins=pads.filter(p=>p.ref===cap).sort((a,b)=>a.pin.localeCompare(b.pin,'en'))
    assert.equal(pins.length,2)
    return pins.map(p=>{
      const peers=pads.filter(q=>q.net===p.net && q.ref===ic)
      assert.ok(peers.length,p.net)
      return Math.min(...peers.map(q=>Math.hypot(q.point[0]-p.point[0],q.point[1]-p.point[1])*.0254))
    })
  })
  return {...assess(e,ps,trace),paired}
}

/** Keep previous board guards, every network length and both bridge distances. */
export function guard(a,b){
  const reason=regression(a,b)
  if(reason)return reason
  if(!(b.probeRows<=a.probeRows))return 'probeRows'
  if(!(b.ground<=a.ground+1e-8))return 'ground'
  for(const k of ['outputs','channels','paired'])if(a[k].some((n,i)=>!(b[k][i]<=n+1e-8)))return k
  if(Object.keys(a.lengths).length!==Object.keys(b.lengths).length ||
    Object.entries(a.lengths).some(([net,v])=>!(b.lengths[net]<=v+1e-8)))return 'netLength'
  return b.crossings<a.crossings || b.treeMm<a.treeMm-1e-6?null:'noGain'
}

/** Shortlist near each non-probe endpoint as well as near the geometric median region. */
export function follow(e,ps,ref,pads){
  const net=e.ipc.find(p=>p.ref===ref)?.net
  const peers=pads.filter(p=>p.net===net && p.ref!==ref && e.model.parts.get(p.ref).group.role!=='test_point')
    .sort((a,b)=>a.ref.localeCompare(b.ref,'en') || a.pin.localeCompare(b.pin,'en'))
  assert.ok(peers.length,ref)
  const sites=probeSites(e,ps,ref), chosen=new Set()
  const d=(q,p)=>Math.hypot(q.x-p.point[0],q.y-p.point[1])
  const take=(cost,n)=>sites.toSorted((a,b)=>cost(a)-cost(b)).slice(0,n).forEach(p=>chosen.add(p))
  take(q=>peers.reduce((s,p)=>s+d(q,p),0),6)
  for(const p of peers)take(q=>d(q,p),4)
  return [...chosen]
}

const scopes={elastic:rcRefs,probe:probeRefs,joint:[...rcRefs,...probeRefs]}
const rowsFor=(e,ps)=>[...new Set(probes(e,ps).map(p=>p.y))].sort((a,b)=>a-b)

/** Independent full-placement verification including probe pitch and rigid anchors. */
export function checkGeometry(e,ps,mode){
  assert.ok(Object.hasOwn(scopes,mode))
  assert.deepEqual(evaluate(e.model,ps).violations,[])
  assert.deepEqual(rowsFor(e,ps),rowsFor(e,e.start))
  for(const [i,p] of ps.entries()){
    const q=e.start[i]
    assert.equal(p.ref,q.ref)
    if(same(p,q)){assert.deepEqual(p,q);continue}
    assert.ok(scopes[mode].includes(p.ref),`Frozen: ${p.ref}`)
    authorize(e,p.ref)
    assert.equal(p.side,'top')
    assert.deepEqual(p,pose(e.model.parts.get(p.ref),p.x,p.y,p.angle))
    if(probeRefs.includes(p.ref)){
      assert.equal(p.angle,q.angle);assert.equal(p.x%80,0)
    }else assert.ok(distance(p,q)<=160)
  }
  const points=probes(e,ps)
  for(const [i,p] of points.entries())for(const q of points.slice(0,i))assert.ok(distance(p,q)>=80,'Probe pitch')
}

function elastic(e,ps,ref){
  authorize(e,ref)
  const old=pos(e.start,ref),result=[]
  for(const angle of [0,90,180,270]){
    const fits=space(e.model,ps,{rules:new Map()},ref,'top',angle)
    for(const dx of [-160,-80,-40,-10,0,10,40,80,160])for(const dy of [-160,-80,-40,-10,0,10,40,80,160]){
      if(Math.hypot(dx,dy)>160 || !fits(old.x+dx,old.y+dy))continue
      const q=pose(e.model.parts.get(ref),old.x+dx,old.y+dy,angle)
      if(!same(q,old)&&distance(q,old)<=160)result.push(q)
    }
  }
  return result
}

const replace=(ps,q)=>ps.with(ps.findIndex(p=>p.ref===q.ref),q)
const compare=(a,b)=>a.crossings-b.crossings || a.treeMm-b.treeMm || a.maxWindow-b.maxWindow || a.travelMm-b.travelMm
const linked={R7:'TP21',C31:'TP39',R40:'TP22',R8:'TP23',C32:'TP41',R41:'TP24',R12:'TP44',R13:'TP44'}

/** Single ordered sweep. Joint trials also examine one RC and its directly connected probe atomically. */
export function solve(e,mode){
  chains(e)
  checkGeometry(e,e.start,mode)
  const before=measureTrial(e,e.start),moves=[],stats={singles:0,pairs:0,rejected:{},improving:0}
  let ps=e.start,current=before
  for(const ref of scopes[mode]){
    const probe=probeRefs.includes(ref), pads=e.proxy(ps,{trace:true}).pads
    const choices=probe?follow(e,ps,ref,pads):elastic(e,ps,ref)
    let best=null
    const rank=[]
    function consider(next,changes){
      stats[changes.length===1?'singles':'pairs']++
      const m=measureTrial(e,next)
      if(changes.length===1)rank.push({q:changes[0],m})
      const reason=guard(current,m)
      if(reason){stats.rejected[reason]=(stats.rejected[reason]??0)+1;return}
      stats.improving++
      if(!best || compare(m,best.m)<0)best={m,changes,next}
    }
    for(const q of choices)consider(replace(ps,q),[q])
    if(mode==='joint' && !probe){
      const tp=linked[ref]
      assert.ok(e.ipc.some(p=>p.ref===ref && p.net===e.ipc.find(t=>t.ref===tp).net))
      for(const {q} of rank.sort((a,b)=>compare(a.m,b.m)).slice(0,3)){
        const moved=replace(ps,q)
        for(const t of follow(e,moved,tp,e.proxy(moved,{trace:true}).pads).slice(0,6)){
          if(!same(t,pos(ps,tp)))consider(replace(moved,t),[q,t])
        }
      }
    }
    if(best){
      ps=best.next;current=best.m
      moves.push({changes:best.changes,metrics:current})
    }
  }
  return {mode,before,after:current,moves,stats,placements:structuredClone(ps)}
}

/** Replay each accepted step rather than trusting the saved totals. */
export function replay(e,result){
  const {mode}=result
  chains(e);checkGeometry(e,e.start,mode)
  let ps=e.start,m=measureTrial(e,ps)
  assert.deepEqual(m,result.before)
  for(const step of result.moves){
    const [a,b]=step.changes
    assert.ok(step.changes.length===1 || (step.changes.length===2 && mode==='joint' && linked[a.ref]===b.ref))
    for(const q of step.changes)ps=replace(ps,q)
    checkGeometry(e,ps,mode)
    const next=measureTrial(e,ps)
    assert.equal(guard(m,next),null)
    assert.deepEqual(next,step.metrics)
    m=next
  }
  assert.deepEqual(ps,result.placements);assert.deepEqual(m,result.after)
  return ps
}
