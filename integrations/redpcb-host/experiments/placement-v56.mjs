/** V5.6: independent module attribution and fixed-site probe swaps, not editor actions. */
import assert from 'node:assert/strict'
import {evaluate,pose} from './placement-solver.mjs'
import {eligible,gate,verify} from './placement-v55.mjs'
import {measureTrial} from './placement-v54.mjs'
import {gridFor} from './placement-p3.mjs'

const index=ps=>new Map(ps.map(p=>[p.ref,p]))
const order=(a,b)=>a.localeCompare(b,'en',{numeric:true})
const close=([x,y,r,t],[l,b,u,v],g)=>x<u+g&&r>l-g&&y<v+g&&t>b-g
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])

/** Include all blockers and their rigid core peers or reject the transplant as a unit. */
export function closure(start,source,refs,allowed,gap,groups=[]){
  const target=index(source), moving=new Set(refs), permitted=new Set(allowed)
  for(const ref of moving){
    if(!permitted.has(ref)||!target.has(ref))return null
    for(const group of groups)if(group.includes(ref))for(const peer of group)moving.add(peer)
    for(const p of start)if(!moving.has(p.ref)&&close(target.get(ref).box,p.box,gap))moving.add(p.ref)
  }
  return [...moving].sort(order)
}

const objectives=['crossings','treeMm','peak','p95','maxCell','maxWindow','travelMm']
const weights={balanced:[5,3,2,2,1,1,.03],congestion:[2,1,6,4,3,3,.01],stable:[3,2,1,1,1,1,.25],robust:[5,3,2,2,1,1,.03]}

/** Reject missing or mismatched scales as well as increases at either additional resolution. */
export function scaleSafe(a,b){
  return a.length===2 && b.length===2 && a.every((m,i)=>m.step===[1.25,5][i] && m.step===b[i].step &&
    ['maxCell','peak','p95'].every(k=>b[i][k]<=m[k]+1e-9))
}

function scales(e,ps){
  const trace=e.proxy(ps,{trace:true})
  return [1.25,5].map(step=>{
    const g=gridFor(trace,125,90,step)
    return {step,peak:g.peak,p95:g.p95,maxCell:g.hotspots[0]?.crossings??0}
  })
}

/** Lower is better; each profile ranks only candidates that have passed all per-net guards. */
export function quality(base,m,profile){
  assert.ok(Object.hasOwn(weights,profile))
  return objectives.reduce((s,k,i)=>s+weights[profile][i]*m[k]/(k==='travelMm'?100:base[k]||1),0)
}

/** Keep non-dominated alternatives in stable objective order. */
export function frontier(options){
  const dominates=(a,b)=>objectives.every(k=>a[k]<=b[k])&&objectives.some(k=>a[k]<b[k])
  return options.filter(b=>!options.some(a=>dominates(a,b))).sort((a,b)=>{
    for(const k of objectives)if(a[k]!==b[k])return a[k]-b[k]
    return 0
  })
}

function contacts(e){
  const byPart=Map.groupBy(e.ipc,p=>p.ref),byNet=Map.groupBy(e.ipc,p=>p.net)
  const result=new Map()
  for(const p of e.start){
    const part=e.model.parts.get(p.ref),pins=byPart.get(p.ref)
    if(part.group.role!=='test_point'||part.locked!==false||part.group.issues?.length!==0||
      part.footprint!=='R0_3MM_PAD'||p.side!=='top'||pins?.length!==1)continue
    const [pin]=pins,n=byNet.get(pin.net).length
    if(pin.mountType==='smt'&&pin.net!=='N/C'&&n>=2&&n<=24)result.set(p.ref,pin.net)
  }
  return result
}

/** Exchange only XY coordinates. Pin identity, angle, side and probe-site set stay fixed. */
export function swap(e,ps,refs){
  const available=contacts(e),points=index(ps)
  assert.ok(refs.length===2&&refs[0]!==refs[1]&&refs.every(r=>available.has(r)&&points.has(r)))
  return ps.map(p=>{
    const i=refs.indexOf(p.ref)
    if(i<0)return p
    const q=points.get(refs[1-i])
    return pose(e.model.parts.get(p.ref),q.x,q.y,p.angle,p.side)
  })
}

/** Enumerate unordered distinct-net pairs without reassigning excluded or high-fanout contacts. */
export function proposals(e,ps){
  const nets=contacts(e),refs=ps.map(p=>p.ref).filter(r=>nets.has(r)).sort(order)
  assert.ok(refs.length<=68)
  return refs.flatMap((a,i)=>refs.slice(i+1).filter(b=>nets.get(a)!==nets.get(b)).map(b=>[a,b]))
}

// Dense Prim length only. Full acceptance always uses the original trace including its edge tie order.
function tree(points){
  const costs=points.map(()=>Infinity)
  costs[0]=0
  let length=0
  for(let i=0;i<points.length;i++){
    let next=-1
    for(let j=0;j<points.length;j++)if(costs[j]>=0 && (next<0||costs[j]<costs[next]))next=j
    length+=costs[next];costs[next]=-1
    for(let j=0;j<points.length;j++)if(costs[j]>0)costs[j]=Math.min(costs[j],distance(points[next],points[j]))
  }
  return length
}

/** Only the two incident nets can change. Preserve the actual pad-to-origin vector on exchange. */
export function shortlist(e,ps,pads){
  const nets=contacts(e),points=index(ps),byNet=Map.groupBy(pads,p=>p.net)
  const lengths=new Map([...byNet].map(([net,rows])=>[net,tree(rows.map(p=>p.point))]))
  function saving(a,b){
    const net=nets.get(a),p=points.get(a),q=points.get(b),rows=byNet.get(net)
    assert.equal(rows?.filter(r=>r.ref===a).length,1,a)
    const moved=rows.map(r=>r.ref===a?[q.x+(r.point[0]-p.x),q.y+(r.point[1]-p.y)]:r.point)
    return lengths.get(net)-tree(moved)
  }
  const rows=[]
  for(const [a,b] of proposals(e,ps)){
    const x=saving(a,b)
    if(x< -1e-7)continue
    const y=saving(b,a)
    if(y< -1e-7)continue
    const travel=2*distance([points.get(a).x,points.get(a).y],[points.get(b).x,points.get(b).y])*.0254
    rows.push({refs:[a,b],gain:(x+y)*.0254,travel})
  }
  return rows.sort((a,b)=>b.gain-a.gain || a.travel-b.travel)
}

/** Test an individual V5 core transplant and record any extra dependencies separately. */
export function attribute(e,source){
  const allowed=eligible(e),target=index(source)
  const groups=e.data.modules.map(m=>m.core.filter(r=>allowed.includes(r))).filter(g=>g.length)
  const pair=groups.filter(g=>g.includes('U3')||g.includes('U4')).flat()
  const batches=[pair,...groups.filter(g=>!g.some(r=>pair.includes(r)))]
  return batches.map(refs=>{
    const all=closure(e.start,source,refs,allowed,e.model.rules.gap,batches)
    if(!all)return {refs,blocked:true}
    const ps=e.start.map(p=>all.includes(p.ref)?target.get(p.ref):p)
    if(evaluate(e.model,ps).violations.length)return {refs,blocked:true}
    verify(e,ps,false,true)
    const m=measureTrial(e,ps)
    const test=gate(e.metrics,m)
    return {refs,extra:all.filter(r=>!refs.includes(r)),metrics:m,gate:test,scaleSafe:test.accepted && scaleSafe(scales(e,e.start),scales(e,ps))}
  })
}

/** Reject against the last accepted state, not just the original reference. */
export function select(base,current,options,profile){
  const score=m=>quality(base,m,profile)
  return options.filter(m=>gate(current,m).accepted && score(m)<score(current)-1e-9)
    .sort((a,b)=>score(a)-score(b))[0]??null
}

/** At most four disjoint swaps, each independently measured on the complete placement. */
export function optimize(e,source,modules,profile){
  const base=measureTrial(e,e.start),target=index(source),steps=[],logs=[],used=new Set()
  let ps=e.start,current=base
  const candidates=modules.filter(g=>g.gate?.accepted && (profile!=='robust'||g.scaleSafe))
  const selected=select(base,base,candidates.map(g=>g.metrics),profile)
  if(selected){
    const group=modules.find(g=>g.metrics===selected),refs=[...group.refs,...group.extra]
    ps=ps.map(p=>refs.includes(p.ref)?target.get(p.ref):p)
    assert.deepEqual(measureTrial(e,ps),selected)
    current=selected;steps.push({type:'module',refs,metrics:selected})
  }
  for(let pass=0;pass<4;pass++){
    const prior=profile==='robust'?scales(e,ps):null
    const pairs=shortlist(e,ps,e.proxy(ps,{trace:true}).pads).filter(p=>p.refs.every(ref=>!used.has(ref))).slice(0,48)
    const options=[],rejected={}
    for(const pair of pairs){
      const next=swap(e,ps,pair.refs)
      if(evaluate(e.model,next).violations.length){rejected.geometry=(rejected.geometry??0)+1;continue}
      const m=measureTrial(e,next)
      assert.ok(Math.abs(current.treeMm-m.treeMm-pair.gain)<1e-6,'Incident length mismatch')
      const test=gate(current,m)
      if(test.accepted && prior && !scaleSafe(prior,scales(e,next)))rejected.scale=(rejected.scale??0)+1
      else if(test.accepted)options.push({refs:pair.refs,metrics:m,next})
      else rejected[test.reason]=(rejected[test.reason]??0)+1
    }
    logs.push({tested:pairs.length,passing:options.length,rejected})
    const m=select(base,current,options.map(p=>p.metrics),profile)
    if(!m)break
    const {refs,next}=options.find(p=>p.metrics===m)
    for(const ref of refs)used.add(ref)
    ps=next;current=m;steps.push({type:'swap',refs,metrics:m})
  }
  return {profile,steps,logs,base,after:current,placements:structuredClone(ps)}
}

/** Reconstruct every intermediate pose and validate explicit movement scope, costs and sites. */
export function replay(e,source,modules,r){
  let ps=e.start,previous=measureTrial(e,ps)
  assert.deepEqual(previous,r.base)
  const used=new Set()
  for(const [i,step] of r.steps.entries()){
    const prior=r.profile==='robust'?scales(e,ps):null
    if(step.type==='module'){
      assert.equal(i,0)
      const target=index(source)
      assert.ok(modules.some(m=>m.gate?.accepted&&JSON.stringify([...m.refs,...m.extra])===JSON.stringify(step.refs)))
      ps=ps.map(p=>step.refs.includes(p.ref)?target.get(p.ref):p)
    }else{
      assert.equal(step.type,'swap')
      for(const ref of step.refs){assert.ok(!used.has(ref));used.add(ref)}
      assert.ok(used.size<=8)
      ps=swap(e,ps,step.refs)
    }
    verify(e,ps,true,true)
    if(prior)assert.ok(scaleSafe(prior,scales(e,ps)))
    const next=measureTrial(e,ps)
    assert.deepEqual(next,step.metrics)
    assert.ok(select(r.base,previous,[next],r.profile))
    previous=next
  }
  assert.deepEqual(previous,r.after);assert.deepEqual(ps,r.placements)
  if(r.steps.length)assert.ok(gate(r.base,previous).accepted)
  return ps
}
