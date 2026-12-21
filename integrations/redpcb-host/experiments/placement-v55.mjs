/** Offline top-side reconstruction. The search uses no manual placement targets. */
import assert from 'node:assert/strict'
import {pose,legal,evaluate,padXY} from './placement-solver.mjs'
import {guard} from './placement-v54.mjs'

const anchors=new Map([['U3','ic_or_module'],['U4','ic_or_module'],['U5','ic_or_module'],['U6','ethernet_controller'],['U8','clock_related']])
const order=(a,b)=>a.localeCompare(b,'en',{numeric:true})
const index=ps=>new Map(ps.map(p=>[p.ref,p]))
const point=p=>[p.x,p.y]
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])
const round=n=>Math.round(n*10)/10
const overlaps=([l,b,r,t],[x,y,u,v],gap)=>l<u+gap&&r>x-gap&&b<v+gap&&t>y-gap
const isProbe=(e,ref)=>e.model.parts.get(ref).group.role==='test_point'

/** Only positively identified, unlocked SMT members of confirmed groups participate. */
export function eligible(e){
  const manual=index(e.manual), pins=Map.groupBy(e.ipc,p=>p.ref)
  return e.start.filter(({ref,side})=>{
    const part=e.model.parts.get(ref),g=part.group,m=manual.get(ref),ps=pins.get(ref)
    if(side!=='top'||part.locked!==false||m?.mountType!=='smt'||m.footprint!==part.footprint||g.issues?.length!==0||
      !ps?.length||!ps.every(p=>p.mountType==='smt'))return false
    if(g.relation==='anchor')return anchors.has(ref)&&anchors.get(ref)===g.role
    if(!['strong','weak','shared'].includes(g.relation)||!g.anchors.length||ps.length!==2||ps.some(p=>!p.net||p.net==='N/C'))return false
    return (g.role==='resistor'&&/^R\d+$/.test(ref)&&/^R(0603|1206)$/.test(part.footprint)) ||
      (g.role==='capacitor'&&/^C\d+$/.test(ref)&&/^C(0603|0805|1206|1210)$/.test(part.footprint))
  }).map(p=>p.ref).sort(order)
}

/** Minimum total cost bijection via successive augmenting paths with row and column potentials. */
export function assign(cost){
  const n=cost.length
  assert.ok(cost.every(row=>row.length===n && row.every(Number.isFinite)))
  const zeros=()=>Array(n+1).fill(0), u=zeros(),v=zeros(),match=zeros(),prev=zeros()
  for(let i=1;i<=n;i++){
    match[0]=i
    const used=zeros(),best=Array(n+1).fill(Infinity)
    let j=0
    do {
      used[j]=1
      const row=match[j]
      let delta=Infinity,next=0
      for(let k=1;k<=n;k++)if(!used[k]){
        const value=cost[row-1][k-1]-u[row]-v[k]
        if(value<best[k]){best[k]=value;prev[k]=j}
        if(best[k]<delta){delta=best[k];next=k}
      }
      assert.ok(Number.isFinite(delta))
      for(let k=0;k<=n;k++){
        if(used[k]){u[match[k]]+=delta;v[k]-=delta}
        else best[k]-=delta
      }
      j=next
    }while(match[j])
    do {const k=prev[j];match[j]=match[k];j=k}while(j)
  }
  const result=[]
  for(let j=1;j<=n;j++)result[match[j]-1]=j-1
  assert.equal(new Set(result).size,n)
  return result
}

function geometry(e){
  const t=e.proxy(e.start,{trace:true,large:true}), start=index(e.start)
  const rows=[...t.pads,...t.largePads].map(p=>{
    const q=start.get(p.ref),x=p.point[0]-q.x,y=p.point[1]-q.y
    return {...p,point:[[x,y],[y,-x],[-x,-y],[-y,x]][q.angle/90]}
  })
  return {nets:Map.groupBy(rows,p=>p.net),pins:Map.groupBy(rows,p=>p.ref)}
}

// Relax virtual module centers against fixed endpoints before occupying any free site.
function targets(e,refs,nets){
  const movable=new Set(refs), links=new Map(refs.map(r=>[r,[]]))
  const add=(a,b,w)=>{if(movable.has(a)&&a!==b)links.get(a).push({b,w})}
  for(const [net,ps] of nets){
    const names=[...new Set(ps.map(p=>p.ref))].filter(r=>!isProbe(e,r)).sort(order)
    if(names.length<2||ps.length>24)continue
    const w=(e.data?.networks.find(n=>n.net===net)?.category==='rails'?.3:1)/(names.length-1)
    for(const a of names)for(const b of names)add(a,b,w)
  }
  for(const ref of refs){
    const g=e.model.parts.get(ref).group
    if(g.relation==='anchor')continue
    for(const a of g.anchors.toSorted(order)){
      const w=({strong:4,weak:1,shared:.6})[g.relation]/g.anchors.length
      add(ref,a,w);add(a,ref,w)
    }
  }
  const [l,b,r,t]=e.model.frame,center=[(l+r)/2,(b+t)/2]
  let centers=new Map(e.start.map(p=>[p.ref,movable.has(p.ref)?center:point(p)]))
  for(let pass=0;pass<24;pass++){
    const next=new Map(centers)
    for(const [ref,edges] of links){
      const total=edges.reduce((s,k)=>s+k.w,0)
      if(total)next.set(ref,[0,1].map(i=>edges.reduce((s,k)=>s+k.w*centers.get(k.b)[i],0)/total))
    }
    centers=next
  }
  return centers
}

/** Rebuild movable origins on a coarse grid, then refine only the winning neighborhood. */
export function plan(e){
  const {model,start}=e, refs=eligible(e), selected=new Set(refs), original=index(start)
  assert.deepEqual(evaluate(model,start).violations,[])
  const placed=index(start.filter(p=>!selected.has(p.ref)).map(p=>pose(model.parts.get(p.ref),p.x,p.y,p.angle)))
  const {nets,pins}=geometry(e), centers=targets(e,refs,nets)
  const phases={anchor:0,strong:1,weak:2,shared:3}
  const sorted=refs.toSorted((a,b)=>{
    const p=model.parts.get(a),q=model.parts.get(b)
    return phases[p.group.relation]-phases[q.group.relation] || q.area-p.area || order(a,b)
  })
  const [l,b,r,t]=model.frame, {gap}=model.rules, zones=[], stats={sampled:0,legal:0}
  assert.ok(refs.length<=110 && (r-l)*(t-b)<=20000000,'Trial budget exceeded')
  for(const ref of sorted){
    if(placed.has(ref))continue
    const batch=['U3','U4'].includes(ref)&&selected.has('U3')&&selected.has('U4')?['U3','U4']:[ref]
    const root=original.get(batch[0]), offsets=batch.map(id=>{
      const p=original.get(id),part=model.parts.get(id)
      const terms=(pins.get(id)??[]).flatMap(p=>{
        const rows=nets.get(p.net)
        if(rows.length>24)return []
        const fixed=rows.filter(q=>placed.has(q.ref)&&!isProbe(e,q.ref)).map(q=>padXY(q,placed.get(q.ref)))
        if(!fixed.length)return []
        return [{p,fixed,w:rows.length>8?.35:1}]
      })
      return {id,part,dx:p.x-root.x,dy:p.y-root.y,angle:p.angle,terms}
    })
    const others=[...placed.values()]
    let best=null,minimum=Infinity
    function visit(x,y){
      stats.sampled++
      const qs=offsets.map(o=>pose(o.part,round(x+o.dx),round(y+o.dy),o.angle))
      if(qs.some(q=>legal(model,q)||others.some(o=>overlaps(q.box,o.box,gap))))return
      stats.legal++
      let score=0
      for(const [i,q] of qs.entries()){
        const {id,part,terms}=offsets[i],g=part.group
        score+=dist(point(q),centers.get(id))*(g.relation==='anchor'?1.5:.25)
        for(const {p,fixed,w} of terms){
          const xy=padXY(p,q)
          score+=w*Math.min(...fixed.map(a=>dist(xy,a)))
        }
        if(g.relation!=='anchor')for(const a of g.anchors){
          if(placed.has(a))score+=dist(q.mid,placed.get(a).mid)*({strong:3,weak:1,shared:.35})[g.relation]/g.anchors.length
        }
        if(g.relation!=='anchor'&&others.some(o=>/^[RC]\d+$/.test(o.ref)&&q.angle%180===o.angle%180&&
          Math.abs(q.mid[0]-o.mid[0])+Math.abs(q.mid[1]-o.mid[1])<=260&&q.mid.some((v,j)=>Math.abs(v-o.mid[j])<=1)))score-=120
      }
      if(score<minimum-1e-8){minimum=score;best=qs}
    }
    for(let x=l+40;x<r;x+=80)for(let y=b+40;y<t;y+=80)visit(x,y)
    assert.ok(best,`No coarse legal site for ${ref}`)
    const focus=best[0]
    for(let dx=-60;dx<=60;dx+=10)for(let dy=-60;dy<=60;dy+=10)visit(focus.x+dx,focus.y+dy)
    for(const q of best){placed.set(q.ref,q);zones.push({ref:q.ref,target:centers.get(q.ref),origin:point(q)})}
  }
  const placements=start.map(p=>selected.has(p.ref)?placed.get(p.ref):structuredClone(p))
  verify(e,placements,false)
  return {placements,refs,zones,stats}
}

/** Check original fixed records and probe-site multiset, not just trial geometry. */
export function verify(e,ps,swap,refined=false){
  const refs=new Set(eligible(e)), sites=rows=>rows.filter(p=>isProbe(e,p.ref)).map(p=>`${p.x}:${p.y}`).sort()
  assert.deepEqual(evaluate(e.model,ps).violations,[])
  assert.deepEqual(sites(ps),sites(e.start))
  for(const [i,p] of ps.entries()){
    const old=e.start[i]
    assert.equal(p.ref,old.ref);assert.equal(p.side,old.side)
    if(!refined || !refs.has(p.ref) || anchors.has(p.ref))assert.equal(p.angle,old.angle)
    if(!refs.has(p.ref) && !(swap&&isProbe(e,p.ref)&&probeAllowed(e,p.ref)))assert.deepEqual(p,old,`Frozen: ${p.ref}`)
    else if(p.x!==old.x||p.y!==old.y||p.angle!==old.angle)assert.deepEqual(p,pose(e.model.parts.get(p.ref),p.x,p.y,p.angle))
  }
  if(refs.has('U3')&&refs.has('U4')){
    const offset=rows=>index(rows).get('U3').y-index(rows).get('U4').y
    assert.equal(offset(ps),offset(e.start))
    assert.equal(index(ps).get('U3').x-index(ps).get('U4').x,index(e.start).get('U3').x-index(e.start).get('U4').x)
  }
}

function probeAllowed(e,ref){
  const p=e.model.parts.get(ref),pins=e.ipc.filter(t=>t.ref===ref)
  return p.locked===false && p.footprint==='R0_3MM_PAD' && p.group.issues.length===0 && pins.length===1 &&
    pins[0].mountType==='smt' && pins[0].net!=='N/C' && e.ipc.filter(t=>t.net===pins[0].net).length<=24
}

/** Match probes to existing identical sites by minimum distance to a same-net non-probe pad. */
export function matchProbes(e,ps){
  const rows=ps.filter(p=>isProbe(e,p.ref)&&probeAllowed(e,p.ref)).sort((a,b)=>order(a.ref,b.ref))
  const t=e.proxy(ps,{trace:true}),cost=rows.map(p=>{
    const pad=t.pads.find(a=>a.ref===p.ref)
    const others=t.pads.filter(a=>a.net===pad?.net&&!isProbe(e,a.ref))
    assert.ok(pad && others.length,p.ref)
    const dx=pad.point[0]-p.x,dy=pad.point[1]-p.y
    return rows.map(site=>Math.min(...others.map(a=>dist([site.x+dx,site.y+dy],a.point))))
  })
  const assignment=assign(cost), placed=index(ps)
  for(const [i,p] of rows.entries()){
    const q=rows[assignment[i]]
    if(q!==p)placed.set(p.ref,pose(e.model.parts.get(p.ref),q.x,q.y,p.angle))
  }
  const result=ps.map(p=>placed.get(p.ref))
  verify(e,result,true)
  return result
}

/** Preserve V5.4 acceptance semantics while listing every regression for diagnosis. */
export function gate(a,b){
  assert.deepEqual(Object.keys(a.lengths).sort(),Object.keys(b.lengths).sort())
  const longer=Object.keys(a.lengths).filter(k=>b.lengths[k]>a.lengths[k]+1e-8).sort()
  const worse=['crossings','treeMm','maxCell','maxWindow','peak','p95','probeRows','ground'].filter(k=>b[k]>a[k]+1e-9)
  if(b.aligned<a.aligned)worse.push('aligned')
  for(const k of ['centers','windows','channels','outputs','paired']){
    assert.equal(a[k].length,b[k].length)
    if(a[k].some((v,i)=>b[k][i]>v+1e-8))worse.push(k)
  }
  const reason=guard(a,b)
  return {accepted:!reason && !longer.length && !worse.length,reason,worse,longer}
}
