/** Offline module hypotheses from frozen groups and physical IPC pins. No placement permissions. */
import assert from 'node:assert/strict'
import {circuitRoles} from '../capabilities/circuit-roles.js'

const cmp=(a,b)=>a.localeCompare(b,'en',{numeric:true}) || (a<b?-1:a>b?1:0)
const ordered=names=>[...new Set(names)].sort(cmp)
const keys=rows=>rows.map(g=>g.refdes)
const sum=xs=>xs.reduce((s,n)=>s+n,0)

/** Keep one physical record per reference. Only anchors and strong links receive a core owner. */
export function modulesFor(groups,pins){
  const records=groups.toSorted((a,b)=>cmp(a.refdes,b.refdes))
  const refs=new Set(keys(records)), anchors=records.filter(g=>g.relation==='anchor'), ids=new Set(keys(anchors))
  assert.ok(ids.size && refs.size===records.length,'Missing anchors or duplicate reference')
  const seen=new Set(), named=pins.filter(p=>p.net!=='N/C'), byPart=Map.groupBy(pins,p=>p.ref)
  for(const p of pins){
    const id=JSON.stringify([p.ref,p.pin])
    assert.ok(p.net && p.pin && refs.has(p.ref) && !seen.has(id),`Invalid IPC pin ${id}`)
    seen.add(id)
  }
  const nets=Map.groupBy(named,p=>p.net), members=new Map()
  for(const [net,ps] of nets)members.set(net,[...Map.groupBy(ps,p=>p.ref)].map(([refdes,p])=>({refdes,pinCount:p.length})))
  const byRef=new Map(), owners=Object.create(null)
  for(const g of records){
    const ref=g.refdes,ps=byPart.get(ref)
    assert.ok(ref && ps && ['anchor','strong','weak','shared','unresolved'].includes(g.relation),ref)
    assert.ok(g.anchorCount===g.anchors.length && new Set(g.anchors).size===g.anchors.length &&
      g.anchors.every(a=>ids.has(a) && a!==ref) && (!g.hint || g.anchors.includes(g.hint)),ref)
    if(g.relation!=='unresolved')assert.equal(g.issues.length,0,ref)
    if(g.relation==='anchor')owners[ref]=ref
    if(['strong','weak'].includes(g.relation)){
      assert.equal(g.anchors.length,1,ref)
      const root=g.anchors[0]
      assert.ok(ps.some(p=>members.get(p.net)?.some(m=>m.refdes===root)),`No IPC link: ${ref} / ${root}`)
      if(g.relation==='strong')owners[ref]=root
    }
    const counts=new Map([...Map.groupBy(ps.filter(p=>p.net!=='N/C'),p=>p.net)].map(([net,rows])=>[net,rows.length]))
    byRef.set(ref,{component:{footprint:g.footprint},counts,pins:ps})
  }
  const {nets:roles}=circuitRoles({members,byRef})
  const networks=ordered(nets.keys()).map(net=>{
    const ps=nets.get(net),role=roles.get(net).role
    const category=ps.length>24?'large':ps.length<2?'singleton':['power','ground'].includes(role)?'rails':'local'
    return {net,role,category,refs:ordered(ps.map(p=>p.ref)),pins:ordered(ps.map(p=>`${p.ref}.${p.pin}`))}
  })
  const modules=anchors.map(g=>{
    const id=g.refdes, linked=relation=>keys(records.filter(p=>p.relation===relation && p.anchors.includes(id)))
    return {id,role:g.role,family:g.family??null,core:[id,...linked('strong')],weak:linked('weak'),shared:linked('shared')}
  })
  const independent=keys(records.filter(g=>g.relation==='unresolved' && g.reason==='independent_constraint'))
  const unresolved=keys(records.filter(g=>g.relation==='unresolved' && !independent.includes(g.refdes)))
  const shared=keys(records.filter(g=>g.relation==='shared'))
  const partition=[...modules.flatMap(m=>[...m.core,...m.weak]),...independent,...unresolved,...shared]
  assert.deepEqual(partition.sort(cmp),keys(records))
  const pinCounts=Object.fromEntries(records.map(g=>[g.refdes,byPart.get(g.refdes).length]))
  return {records,modules,owners,independent,unresolved,shared,networks,pinCounts,nc:pins.length-named.length}
}

/** One unit per spanning non-rail net, divided over its distinct unordered module pairs. */
export function matrixFor(data,includeWeak){
  const ids=data.modules.map(m=>m.id), owner=new Map(Object.entries(data.owners))
  if(includeWeak)for(const m of data.modules)for(const ref of m.weak)owner.set(ref,m.id)
  const pairs=[]
  for(const [i,a] of ids.entries())for(const b of ids.slice(i+1))pairs.push({a,b,local:[],rails:[],large:[],bridges:[],weight:0})
  const nets=data.networks.map(n=>{
    const modules=ordered(n.refs.map(ref=>owner.get(ref)).filter(Boolean))
    const k=modules.length, pairCount=k*(k-1)/2
    if(pairCount)for(const p of pairs){
      if(!modules.includes(p.a)||!modules.includes(p.b))continue
      p[n.category].push(n.net)
      if(n.category==='local')p.weight+=1/pairCount
    }
    return {net:n.net,category:n.category,modules,outside:n.refs.filter(r=>!owner.has(r))}
  })
  // Keep two-terminal evidence separate from net incidence; a resistor or capacitor is not a wire.
  for(const g of data.records.filter(g=>g.relation==='shared' && g.anchors.length===2 && /^[RC]\d+$/.test(g.refdes))){
    const [a,b]=ordered(g.anchors), connected=nets.filter(n=>n.outside.includes(g.refdes))
    if(data.pinCounts[g.refdes]!==2 || connected.length!==2 || connected.some(n=>n.category!=='local' || n.modules.length!==1))continue
    const left=connected.find(n=>n.modules[0]===a),right=connected.find(n=>n.modules[0]===b)
    if(left && right)pairs.find(p=>p.a===a&&p.b===b).bridges.push({ref:g.refdes,left:left.net,right:right.net})
  }
  const total=nets.filter(n=>n.category==='local' && n.modules.length>1).length
  assert.ok(Math.abs(sum(pairs.map(p=>p.weight))-total)<1e-8)
  const matrix=ids.map(a=>ids.map(b=>a===b?0:pairs.find(p=>(p.a===a&&p.b===b)||(p.a===b&&p.b===a)).weight))
  return {ids,total,nets,pairs,matrix}
}

const pinKey=p=>`${p.ref}.${p.pin}`
const mm=(p,q)=>Math.hypot(p[0]-q[0],p[1]-q[1])*.0254

/** Compare like-for-like module pairs independently of the layout-dependent MST edge choices. */
export function spatial(data,ps,trace){
  const positions=new Map(ps.map(p=>[p.ref,p]))
  assert.equal(ps.length,data.records.length)
  assert.deepEqual(ordered(positions.keys()),keys(data.records))
  for(const p of ps)assert.ok([p.x,p.y,p.angle].every(Number.isFinite) && ['top','bottom'].includes(p.side),p.ref)
  const pads=Map.groupBy(trace.pads,p=>p.net)
  const eligible=data.networks.filter(n=>['local','rails'].includes(n.category))
  assert.equal(eligible.length,pads.size)
  for(const n of eligible){
    const rows=pads.get(n.net)
    assert.equal(rows?.length,n.pins.length,n.net)
    assert.deepEqual(ordered(rows.map(pinKey)),n.pins,n.net)
  }
  const origin=ref=>[positions.get(ref).x,positions.get(ref).y]
  const modules=data.modules.map(m=>{
    const [x,y]=origin(m.id),a=positions.get(m.id)
    const members=m.core.slice(1).map(ref=>{
      const p=positions.get(ref)
      return {ref,dx:(p.x-x)*.0254,dy:(p.y-y)*.0254,mm:mm(origin(ref),[x,y]),angle:p.angle,side:p.side}
    })
    return {id:m.id,x:x*.0254,y:y*.0254,side:a.side,angle:a.angle,members,
      meanMm:members.length?sum(members.map(p=>p.mm))/members.length:null}
  })
  function nearest(net,a,b){
    const rows=pads.get(net)
    const options=[]
    for(const p of rows.filter(a))for(const q of rows.filter(b))options.push({net,from:pinKey(p),to:pinKey(q),mm:mm(p.point,q.point),
      opposite:positions.get(p.ref).side!==positions.get(q.ref).side})
    assert.ok(options.length,net)
    return options.sort((p,q)=>p.mm-q.mm || cmp(p.from,q.from) || cmp(p.to,q.to))[0]
  }
  const pairs=matrixFor(data,false).pairs.map(({a,b,local,bridges})=>{
    const left=p=>data.owners[p.ref]===a,right=p=>data.owners[p.ref]===b
    const direct=local.map(net=>nearest(net,left,right))
    const via=bridges.map(link=>{
      const middle=p=>p.ref===link.ref
      const legs=[nearest(link.left,left,middle),nearest(link.right,middle,right)]
      return {ref:link.ref,legs,mm:sum(legs.map(p=>p.mm))}
    })
    return {a,b,originMm:mm(origin(a),origin(b)),direct,via}
  })
  const edgeClasses=Object.fromEntries(['internal','between','outside'].map(k=>[k,{count:0,mm:0}]))
  const outside={}, roles=new Map(data.records.map(g=>[g.refdes,data.owners[g.refdes]?'core':
    data.independent.includes(g.refdes)?g.role:g.relation]))
  for(const {a,b} of trace.segments){
    const x=data.owners[a.ref],y=data.owners[b.ref]
    const row=edgeClasses[!x||!y?'outside':x===y?'internal':'between']
    row.count++;row.mm+=mm(a.point,b.point)
    if(!x||!y){
      const category=[roles.get(a.ref),roles.get(b.ref)].sort().join('/')
      const bucket=outside[category]??={count:0,mm:0}
      bucket.count++;bucket.mm+=mm(a.point,b.point)
    }
  }
  assert.equal(sum(Object.values(edgeClasses).map(c=>c.count)),trace.edges)
  assert.ok(Math.abs(sum(Object.values(edgeClasses).map(c=>c.mm))-trace.treeMil*.0254)<1e-6)
  assert.equal(sum(Object.values(outside).map(c=>c.count)),edgeClasses.outside.count)
  return {modules,pairs,edgeClasses,outside,crossings:trace.crossings,treeMm:trace.treeMil*.0254}
}
