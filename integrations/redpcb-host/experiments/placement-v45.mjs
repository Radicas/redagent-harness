/** Power-only counterfactuals. No editor permissions or production side choices. */
import assert from 'node:assert/strict'
import {evaluate,pose} from './placement-solver.mjs'
import {space,review} from './placement-v44.mjs'
import {regression} from './placement-v4.mjs'

const plans={A:{},B:{probes:true},C:{limit:1},D:{limit:2},E:{limit:2,probes:true},T:{limit:2,top:true}}
const byRef=ps=>new Map(ps.map(p=>[p.ref,p]))
const dist=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y)
const same=(p,q)=>p.x===q.x && p.y===q.y && p.angle===q.angle && p.side===q.side

/** Separate access counts and projected HPWL; large nets never contribute to historical MST scores. */
export function largeNets(e,placements,pads){
  const positions=byRef(placements), types=new Map(e.ipc.map(p=>[`${p.ref}.${p.pin}`,p.mountType]))
  return [...Map.groupBy(pads,p=>p.net)].map(([net,rows])=>{
    const span=i=>{
      const xs=rows.map(p=>p.point[i])
      return Math.max(...xs)-Math.min(...xs)
    }
    const counts={topTest:0,topOther:0,bottomTest:0,bottomOther:0,through:0}
    for(const p of rows){
      const type=types.get(`${p.ref}.${p.pin}`)
      assert.ok(type==='smt'||type==='through')
      const suffix=e.model.parts.get(p.ref).group.role==='test_point'?'Test':'Other'
      counts[type==='through'?'through':positions.get(p.ref).side+suffix]++
    }
    return {net,pins:rows.length,hpwlMm:(span(0)+span(1))*.0254,...counts}
  })
}

function setup(e,id){
  assert.ok(Object.hasOwn(plans,id))
  const plan=plans[id], rules=new Map(), manual=byRef(e.manual), pins=Map.groupBy(e.ipc,p=>p.ref)
  const active=plan.limit?e.refs.toSorted():[], probes=plan.probes?e.probes:[]
  assert.ok(active.length<=4 && new Set([...active,...probes]).size===active.length+probes.length)
  const ensure=ref=>{
    const m=manual.get(ref),part=e.model.parts.get(ref),ps=pins.get(ref)
    assert.ok(m?.mountType==='smt' && m.footprint===part?.footprint && ps?.length && ps.every(p=>p.mountType==='smt'),ref)
    if(!rules.has(ref))rules.set(ref,{mountType:'smt',allowedSides:['top'],fixedSide:true,flipAllowed:false,allowProjection:false,projectionPeers:new Set()})
    return rules.get(ref)
  }
  for(const ref of [...active,...probes]){
    const rule=ensure(ref), part=e.model.parts.get(ref), ps=pins.get(ref), g=part.group
    assert.ok(manual.get(ref).side==='bottom' && part.locked===false && g.issues?.length===0 && e.start.some(p=>p.ref===ref&&p.side==='top'),ref)
    if(probes.includes(ref))assert.ok(g.role==='test_point' && /^TP\d+$/.test(ref) && ps.length===1,ref)
    else {
      assert.ok((g.role==='resistor' && /^R\d+$/.test(ref) && part.footprint==='R0603') ||
        (ref==='C56' && g.role==='capacitor' && part.footprint==='C0603'),ref)
      assert.ok(['strong','weak','shared'].includes(g.relation) && ps.length===2 && ps[0].net!==ps[1].net,ref)
      for(const p of ps){
        const n=e.ipc.filter(q=>q.net===p.net).length
        assert.ok(p.net!=='N/C' && n>=2 && n<=24,ref)
      }
    }
    if(!plan.top)Object.assign(rule,{allowedSides:['top','bottom'],fixedSide:false,flipAllowed:true})
  }
  if(!plan.top && active.length)for(const [a,b] of e.pairs){
    assert.ok(active.includes(a) && manual.get(b)?.side==='top' && !active.includes(b),b)
    const peer=e.model.parts.get(b)
    assert.ok(['diode','capacitor','ic_or_module'].includes(peer.group.role) && peer.group.issues?.length===0 && peer.group.relation!=='unresolved',b)
    for(const [x,y] of [[a,b],[b,a]]){
      const rule=ensure(x)
      rule.allowProjection=true
      rule.projectionPeers.add(y)
    }
  }
  const initial=e.start.map(p=>probes.includes(p.ref)?pose(e.model.parts.get(p.ref),p.x,p.y,p.angle,'bottom'):p)
  return {plan,active,initial,options:{mode:'dual_side',rules,start:e.start}}
}

/** Audit by rebuilding the plan, including fixed XY for probes and frozen projection peers. */
export function check(e,id,ps){
  const {plan,active,initial,options}=setup(e,id)
  assert.equal(ps.length,e.start.length)
  let n=0
  for(const [i,p] of ps.entries()){
    const q=initial[i]
    assert.equal(p.ref,q.ref)
    if(!active.includes(p.ref) || same(p,q))assert.deepEqual(p,q,`Frozen: ${q.ref}`)
    else {
      n++
      assert.ok(dist(p,q)<=160 && p.side===(plan.top?'top':'bottom'))
      assert.deepEqual(p,pose(e.model.parts.get(p.ref),p.x,p.y,p.angle,p.side))
    }
  }
  assert.ok(n<=(plan.limit??0))
  return review(e,ps,options)
}

function compare(a,b){
  for(const k of ['crossings','cross','mixed','treeMm','maxWindow','travelMm']){
    const diff=a[k]-b[k]
    if(Math.abs(diff)>1e-8)return diff
  }
  return 0
}

/** One local sweep plus a bounded pair comparison using at most six legal poses per reference. */
export function run(e,id){
  const {plan,active,initial,options}=setup(e,id), side=plan.top?'top':'bottom'
  const base=check(e,id,initial), stats={sampled:0,legal:0,pairs:0,passing:0,projected:0,projectedPassing:0,rejected:{}}, pool=[]
  let placements=initial, metrics=base, projectedBest=null
  function assess(ps){
    const m=review(e,ps,options)
    const index=byRef(ps)
    const pairs=e.pairs.filter(([a,b])=>{
      const p=index.get(a),q=index.get(b)
      if(p.side===q.side)return false
      const [l,d,r,t]=p.box,[x,y,u,v]=q.box
      return l<u && r>x && d<v && t>y
    })
    if(pairs.length)stats.projected++
    const reason=regression(base,m) || (m.crossings===base.crossings && m.treeMm>=base.treeMm-1e-7?'noGain':null)
    if(!reason){
      if(pairs.length){
        stats.projectedPassing++
        if(!projectedBest || m.treeMm<projectedBest.metrics.treeMm)projectedBest={metrics:m,pairs,changes:ps.filter((p,i)=>active.includes(p.ref)&&!same(p,initial[i]))}
      }
      stats.passing++
      if(placements===initial || compare(m,metrics)<0){placements=ps;metrics=m}
    }else stats.rejected[reason]=(stats.rejected[reason]??0)+1
    return m
  }
  for(const ref of active){
    const index=initial.findIndex(p=>p.ref===ref),old=initial[index],part=e.model.parts.get(ref),poses=[]
    for(const angle of [0,90,180,270]){
      const fits=space(e.model,initial,options,ref,side,angle)
      for(const dx of [-160,-80,-40,-10,0,10,40,80,160])for(const dy of [-160,-80,-40,-10,0,10,40,80,160]){
        if(Math.hypot(dx,dy)>160)continue
        stats.sampled++
        const x=old.x+dx,y=old.y+dy
        if(!fits(x,y))continue
        const q=pose(part,x,y,angle,side)
        if(dist(q,old)>160 || same(old,q))continue
        stats.legal++
        const m=assess(initial.with(index,q))
        poses.push({index,q,m})
      }
    }
    pool.push(poses.sort((a,b)=>compare(a.m,b.m)).slice(0,6))
  }
  if(plan.limit===2)for(const [i,left] of pool.entries())for(const right of pool.slice(i+1)){
    for(const a of left)for(const b of right){
      const ps=initial.with(a.index,a.q).with(b.index,b.q)
      if(evaluate(e.model,ps,options).violations.length)continue
      stats.pairs++
      assess(ps)
    }
  }
  assert.deepEqual(check(e,id,placements),metrics)
  assert.equal(stats.passing+Object.values(stats.rejected).reduce((s,n)=>s+n,0),stats.legal+stats.pairs)
  if(projectedBest){
    const patch=byRef(projectedBest.changes)
    assert.deepEqual(check(e,id,initial.map(p=>patch.get(p.ref)??p)),projectedBest.metrics)
  }
  return {id,stats,metrics,projectedBest,placements:structuredClone(placements),changes:placements.filter((p,i)=>!same(p,e.start[i])).map(p=>p.ref)}
}
