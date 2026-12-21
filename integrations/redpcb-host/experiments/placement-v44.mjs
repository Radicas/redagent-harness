/** Conservative offline Power experiment. No opposing overlap is granted by a manual example. */
import assert from 'node:assert/strict'
import {pose,evaluate,legal} from './placement-solver.mjs'
import {gridFor} from './placement-p3.mjs'
import {regression,windowMetrics} from './placement-v4.mjs'
import {splitEdges,contactType} from './placement-v42.mjs'

const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)
const angles=[0,90,180,270]
const faces=['top','bottom']

/** A mechanical part can have an electrical through contact; read access per IPC pin. */
export function contacts(trial,records){
  assert.equal(records.length,trial.ipc.length)
  return trial.ipc.map((pin,i)=>{
    const line=records[i],side=trial.manual.find(p=>p.ref===pin.ref).side
    assert.equal(pin.ref,line.slice(20,26).trim());assert.equal(pin.pin,line.slice(27,31).trim())
    assert.equal(pin.net,line.slice(3,20).trim())
    return {...pin,mountType:contactType(line.slice(0,3),line.slice(38,41),side)}
  })
}

/** Never silently adopt an extra assembly face when engineering costs are unknown. */
export function decision({top,bottom}){
  if(!bottom)return top?'top':'baseline'
  if(!top || regression(bottom.after,top.after))return 'review'
  return top.after.cross<=bottom.after.cross && top.after.mixed<=bottom.after.mixed?'top':'review'
}

/** Limit the hypothetical flip policy to an explicit subset of bottom-reference R0603s. */
export function policy({model,start,manual,ipc},refs) {
  assert.ok(refs.length<=4 && new Set(refs).size===refs.length)
  const rules=new Map()
  for(const ref of refs){
    const part=model.parts.get(ref), a=manual.find(p=>p.ref===ref), pins=ipc.filter(p=>p.ref===ref)
    assert.ok(part?.locked===false && /^R\d+$/.test(ref) && part.footprint==='R0603' && part.group.role==='resistor' &&
      ['strong','weak','shared'].includes(part.group.relation) && part.group.issues?.length===0,ref)
    assert.ok(a?.side==='bottom' && a.mountType==='smt' && a.footprint===part.footprint && start.find(p=>p.ref===ref)?.side==='top',ref)
    assert.ok(pins.length===2 && pins[0].pin!==pins[1].pin && pins[0].net!==pins[1].net &&
      pins.every(p=>p.mountType==='smt' && p.net && p.net!=='N/C'),ref)
    for(const pin of pins){
      const n=ipc.filter(p=>p.net===pin.net).length
      assert.ok(n>=2 && n<=24,ref)
    }
    rules.set(ref,{mountType:'smt',allowedSides:faces,flipAllowed:true,allowProjection:false})
  }
  return {mode:'dual_side',start,rules}
}

/** Exact legal-origin predicate for one envelope, excluding the moving part, not a flip authorization. */
export function space(model,positions,options,ref,side,angle) {
  const part=model.parts.get(ref), rule=options.rules.get(ref)
  const obstacles=positions.filter(p=>{
    const other=options.rules.get(p.ref)
    return p.ref!==ref && !(p.side!==side && rule?.mountType==='smt' && other?.mountType==='smt' &&
      rule.allowProjection===true && other.allowProjection===true)
  }).map(p=>pose(model.parts.get(p.ref),p.x,p.y,p.angle,p.side).box)
  const gap=model.rules.gap
  return (x,y)=>{
    if(!Number.isFinite(x)||!Number.isFinite(y)) return false
    const q=pose(part,x,y,angle,side), [l,b,r,t]=q.box
    return !legal(model,q,rule?.mountType) && !obstacles.some(([a,d,u,v])=>l<u+gap && r>a-gap && b<v+gap && t>d-gap)
  }
}

/** Sample legal origins, not free copper area. Remove only the named reference from the obstacles. */
export function atlas(e,refs,step=100){
  assert.ok(Number.isFinite(step) && step>=1)
  const layers={shared:[],top:[],bottom:[]}, rules=new Map()
  for(const p of e.start){
    const mountType=e.manual.find(q=>q.ref===p.ref)?.mountType??'unknown'
    rules.set(p.ref,{mountType})
    layers[mountType==='smt'?p.side:'shared'].push({ref:p.ref,box:p.box})
  }
  for(const o of e.model.obstacles)layers[faces.includes(o.side)?o.side:'shared'].push(o)
  const [l,b,r,t]=e.model.frame, points=[]
  for(let y=b+step/2;y<t;y+=step)for(let x=l+step/2;x<r;x+=step)points.push([x,y])
  const samples=refs.map(ref=>{
    const part=e.model.parts.get(ref)
    return {ref,footprint:part.footprint,angles:angles.map(angle=>{
      const counts={angle}
      for(const side of faces){
        const fits=space(e.model,e.start,{rules},ref,side,angle)
        counts[side]=points.filter(([x,y])=>fits(x,y)).length
      }
      return counts
    })}
  })
  return {step,total:points.length,layers,samples}
}

/** V2 alignment counts only parallel, nearby passives on the same face. */
function align(model,ps){
  const rc=ps.filter(p=>['resistor','capacitor'].includes(model.parts.get(p.ref).group.role))
    .map(p=>pose(model.parts.get(p.ref),p.x,p.y,p.angle,p.side))
  return rc.filter(p=>rc.some(q=>{
    if(p===q || p.side!==q.side || p.angle%180!==q.angle%180)return false
    const dx=Math.abs(p.mid[0]-q.mid[0]),dy=Math.abs(p.mid[1]-q.mid[1])
    return dx+dy<=260 && Math.min(dx,dy)<=1
  })).length
}

/** Counterfactual only: no coordinates or permission returned for use in the solver. */
export function scenario(e,ref){
  const part=e.model.parts.get(ref), i=e.start.findIndex(p=>p.ref===ref), p=e.start[i]
  const manual=e.manual.find(q=>q.ref===ref)
  assert.ok(p.side==='top' && manual.side==='bottom' && manual.mountType==='smt')
  const pins=e.ipc.filter(q=>q.ref===ref).map(q=>({net:q.net,pin:q.pin,size:e.ipc.filter(t=>t.net===q.net).length}))
  const covered=pins.every(q=>q.size>=2 && q.size<=24 && q.net!=='N/C')
  const eligible=covered && part.group.role==='resistor' && part.footprint==='R0603' && part.locked===false &&
    ['strong','shared','weak'].includes(part.group.relation) && part.group.issues?.length===0
  const ps=e.start.with(i,pose(part,p.x,p.y,p.angle,'bottom'))
  const rules=new Map([[ref,{mountType:'smt'}]])
  const {violations}=evaluate(e.model,ps,{mode:'fixed_side',start:ps,rules})
  const after=violations.length?null:statistics(e,ps,0)
  return {ref,role:part.group.role,footprint:part.footprint,pins,covered,eligible,violations,after}
}

/** Rebuild legality, P3 windows and cross-face costs from a complete candidate. */
export function review(e,ps,options){
  let travelMm=0
  for(const [i,p] of ps.entries()){
    const old=e.start[i]
    assert.equal(p.ref,old.ref)
    if(!options.rules.has(p.ref))assert.deepEqual(p,old,`Frozen: ${p.ref}`)
    else {
      assert.ok(distance(p,old)<=160)
      travelMm+=distance(p,old)*.0254
    }
  }
  const geometry=evaluate(e.model,ps,options)
  assert.deepEqual(geometry.violations,[])
  return statistics(e,ps,travelMm)
}

function statistics(e,ps,travelMm){
  const trace=e.proxy(ps,{trace:true,segments:true}), grid=gridFor(trace,125,90,2.5)
  const split=splitEdges(trace,e.ipc,ps)
  return {...windowMetrics(grid,e.targets),crossings:trace.crossings,treeMm:trace.treeMil*.0254,peak:grid.peak,p95:grid.p95,
    aligned:align(e.model,ps),travelMm,cross:split.edgeCounts.cross,mixed:split.mixedSmtNets,through:split.edgeCounts.through,
    bottom:ps.filter(p=>p.side==='bottom').length}
}

// No invented millimetre equivalent for a layer change. Prefer fewer cross edges on a crossing tie.
function better(a,b){
  for(const k of ['crossings','cross','mixed','treeMm','maxWindow','travelMm']) if(Math.abs(a[k]-b[k])>1e-8)return a[k]<b[k]
  return false
}

/** One bounded sweep from the same baseline for top controls and one-flip alternatives. */
export function search(e,refs){
  const options=policy(e,refs),before=review(e,e.start,options)
  const result={before,top:null,bottom:null,perRef:[]}
  for(const ref of refs.toSorted()){
    const i=e.start.findIndex(p=>p.ref===ref),old=e.start[i],part=e.model.parts.get(ref)
    const row={ref}
    for(const side of faces){
      let best=null, sampled=0, legalCount=0
      const reasons={}
      for(const angle of angles){
        const fits=space(e.model,e.start,options,ref,side,angle)
        for(const dx of [-160,-80,-40,-10,0,10,40,80,160])for(const dy of [-160,-80,-40,-10,0,10,40,80,160]){
          if(Math.hypot(dx,dy)>160)continue
          sampled++
          const x=old.x+dx,y=old.y+dy
          if(!fits(x,y))continue
          const q=pose(part,x,y,angle,side)
          if(distance(q,old)>160)continue
          legalCount++
          const ps=e.start.with(i,q), after=review(e,ps,options)
          const reason=regression(before,after) || (after.crossings===before.crossings && after.treeMm>=before.treeMm-1e-7?'noGain':null)
          if(reason){reasons[reason]=(reasons[reason]??0)+1;continue}
          if(!best || better(after,best.after))best={q,after}
          if(!result[side] || better(after,result[side].after))result[side]={ref,after,placements:ps}
        }
      }
      row[side]={sampled,legalCount,reasons,best}
    }
    result.perRef.push(row)
  }
  return result
}
