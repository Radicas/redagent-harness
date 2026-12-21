/** Rectangular top-side search and optional two-sided geometry checks. No editor commands. */
import assert from 'node:assert/strict'

const rotate = ([x,y], angle) => [[x,y],[-y,x],[-x,-y],[y,-x]][angle/90]
const bounds = points => [Math.min(...points.map(p=>p[0])), Math.min(...points.map(p=>p[1])),
  Math.max(...points.map(p=>p[0])), Math.max(...points.map(p=>p[1]))]
const inside = ([l,b,r,t], [x,y]) => x>=l && x<=r && y>=b && y<=t
const close = (a,b,g) => a[0]<b[2]+g && b[0]<a[2]+g && a[1]<b[3]+g && b[1]<a[3]+g
const rounded = x => Math.round(x*10)/10
const center = ([l,b,r,t]) => [(l+r)/2,(b+t)/2]
const distance = (a,b) => Math.abs(a[0]-b[0])+Math.abs(a[1]-b[1])
const angles = [0,90,180,270]

/**
 * @param board - Validated mil snapshot with explicit component locks.
 * @param groups - One candidate per physical reference.
 * @param rules - Trial gap, edge clearance, grid in mils and search passes.
 * @returns Geometry relative to footprint origins, net incidences and review constraints.
 */
export function extract(board,groups,rules) {
  assert.equal(board.units,'mils'); assert.equal(board.accuracy,1)
  assert.ok([rules.gap,rules.edge,rules.grid].every(v=>Number.isFinite(v)&&v>=1))
  assert.ok(Number.isSafeInteger(rules.passes)&&rules.passes>=0)
  assert.equal(board.loops?.length,1,'Only one rectangular outer ring is supported')
  const loop=board.loops[0]
  assert.equal(loop.length,4)
  for (const [i,[x,y,u,v,a]] of loop.entries()) {
    const next=loop[(i+1)%4]
    assert.ok(a===0 && (x===u)!==(y===v) && u===next[0] && v===next[1] && (x===u)!==(next[0]===next[2]))
  }
  const frame=bounds(loop), available=board.shapes.filter(s=>s.subclass==='PACKAGE GEOMETRY/PLACE_BOUND_TOP')
  assert.equal(available.length,board.components.length)
  const obstacles=board.shapes.filter(s=>close(frame,s.bbox.flat(),0) && !available.includes(s)).map(s=>({layer:s.subclass,box:s.bbox.flat()}))
  const used=new Set(), parts=new Map(), nets=new Map(), links=[]
  const byRef=new Map(groups.map(g=>[g.refdes,g]))
  assert.equal(groups.length,board.components.length)
  for(const c of board.components){
    assert.ok(c.locked===false && c.side==='top' && angles.includes(c.rotation) && c.footprint && !parts.has(c.name),c.name)
    const matches=available.filter(s=>inside(s.bbox.flat(),c.position))
    assert.ok(matches.length===1&&!used.has(matches[0]),`Ambiguous place bounds: ${c.name}`)
    used.add(matches[0])
    const group=byRef.get(c.name);assert.ok(group)
    const local=point=>rotate(point.map((v,i)=>v-c.position[i]),(360-c.rotation)%360)
    const pins=board.pins.filter(p=>p.refdes===c.name)
    const envelope=[matches[0],...pins].flatMap(p=>p.bbox.map(local))
    const box=bounds(envelope)
    assert.ok(box.every(Number.isFinite)&&box[2]>box[0]&&box[3]>box[1])
    const part={ref:c.name,footprint:c.footprint,group,box,pads:[],nets:new Set(),links:[],area:(box[2]-box[0])*(box[3]-box[1])}
    parts.set(c.name,part)
    for(const pin of pins){
      if(!pin.net) continue
      if(!nets.has(pin.net)) nets.set(pin.net,[])
      const pad={ref:c.name,point:local(center(pin.bbox.flat())),net:pin.net}
      nets.get(pin.net).push(pad);part.pads.push(pad);part.nets.add(pin.net)
    }
  }
  for(const p of parts.values()){
    const g=p.group
    if(g.relation==='unresolved'||g.relation==='anchor')continue
    const refs=g.hint?[g.hint]:g.anchors
    for(const ref of refs){
      const other=parts.get(ref);assert.ok(other && other!==p)
      const link={a:p.ref,b:ref,weight:({strong:2,weak:0.45,shared:0.3})[g.relation]/refs.length}
      p.links.push(link);other.links.push(link);links.push(link)
    }
  }
  return {frame,parts,nets,links,obstacles,rules}
}

const validSide = side => side==='top'||side==='bottom'
const localXY = ([x,y],angle,side) => rotate([side==='bottom'?-x:x,y],angle)

/** Reflect local X on the bottom before rotating about the footprint origin. */
export function pose(part,x,y,angle,side='top'){
  assert.ok(validSide(side) && angles.includes(angle))
  const [l,b,r,t]=part.box
  const box=bounds([localXY([l,b],angle,side),localXY([r,t],angle,side)]).map((v,i)=>v+(i%2?y:x))
  return {ref:part.ref,x,y,angle,side,box,mid:center(box)}
}
/** Locate a pad center in board coordinates after an orthogonal rotation. */
export function padXY(pad,pos){const [x,y]=localXY(pad.point,pos.angle,pos.side);return [x+pos.x,y+pos.y]}
function span(points){if(points.length<2)return 0;const [l,b,r,t]=bounds(points);return r-l+t-b}
const weight = pads => pads.length>8?0.1:1
/** Return the violated boundary rule, if any. */
export function legal(data,p,mountType){
  const [l,b,r,t]=data.frame,[x,y,u,v]=p.box,{gap,edge}=data.rules
  if(x<l+edge||y<b+edge||u>r-edge||v>t-edge)return 'edge'
  if(data.obstacles.some(s=>(mountType!=='smt'||!validSide(s.side)||s.side===p.side)&&close(s.box,p.box,gap)))return 'obstacle'
}

/** Explicit peer lists narrow the legacy bilateral SMT projection approval. */
export function mayProject(rules,a,b){
  const x=rules.get(a),y=rules.get(b)
  if(x?.mountType!=='smt'||y?.mountType!=='smt'||x.allowProjection!==true||y.allowProjection!==true)return false
  if(x.projectionPeers===undefined && y.projectionPeers===undefined)return true
  return x.projectionPeers instanceof Set && y.projectionPeers instanceof Set && x.projectionPeers.has(b) && y.projectionPeers.has(a)
}

function sideCheck(data,{mode,start,rules}) {
  assert.ok(['top_only','bottom_only','fixed_side','dual_side'].includes(mode))
  const index=new Map(start.map(p=>[p.ref,p]))
  assert.ok(index.size===data.parts.size && start.length===index.size && rules instanceof Map)
  return p=>{
    const from=index.get(p.ref), policy=rules.get(p.ref), part=data.parts.get(p.ref)
    assert.ok(from && validSide(from.side) && validSide(p.side),p.ref)
    if(mode==='top_only') assert.equal(p.side,'top')
    if(mode==='bottom_only') assert.equal(p.side,'bottom')
    if(part.locked!==false) assert.ok(p.x===from.x && p.y===from.y && p.angle===from.angle && p.side===from.side,p.ref)
    if(policy?.allowedSides!==undefined) assert.ok(Array.isArray(policy.allowedSides) && policy.allowedSides.every(validSide) && policy.allowedSides.includes(p.side),p.ref)
    if(from.side!==p.side) assert.ok(mode!=='fixed_side' && policy?.flipAllowed===true &&
      (policy.fixedSide===false || policy.fixedSide===undefined) && policy.mountType==='smt' && policy.allowedSides?.includes(p.side),p.ref)
    return policy
  }
}

/**
 * @param data - Extracted trial constraints.
 * @param placements - Complete candidate or independent editor readback.
 * @param options - Optional mode, complete starting poses and per-ref rules. Without options only top poses are valid.
 * @returns Clearance violations and estimated pin-center half-perimeter wire length in mils.
 */
export function evaluate(data,placements,options){
  assert.equal(placements.length,data.parts.size)
  const positions=new Map(),violations=[]
  const check=options && sideCheck(data,options)
  for(const row of placements){
    const {ref,x,y,angle,side}=row
    assert.ok(!positions.has(ref)&&data.parts.has(ref)&&Number.isFinite(x)&&Number.isFinite(y)&&angles.includes(angle))
    if(!check) assert.equal(side,'top')
    const policy=check?.(row)
    const p=pose(data.parts.get(ref),x,y,angle,side),kind=legal(data,p,policy?.mountType)
    if(kind)violations.push({ref,kind})
    for(const q of positions.values()){
      if(p.side!==q.side && mayProject(options.rules,ref,q.ref))continue
      if(close(p.box,q.box,data.rules.gap))violations.push({ref,other:q.ref,kind:'overlap'})
    }
    positions.set(ref,p)
  }
  let hpwl=0,score=0
  for(const pads of data.nets.values()){
    const length=span(pads.map(p=>padXY(p,positions.get(p.ref))))
    hpwl+=length;score+=length*weight(pads)
  }
  for(const link of data.links)score+=distance(positions.get(link.a).mid,positions.get(link.b).mid)*link.weight
  return {violations,hpwl,score}
}

/** Score incident nets and group links relative to already placed neighbors. */
export function costOf(data,part,placed){
  const terms=[...part.nets].map(net=>{
    const pads=data.nets.get(net),fixed=pads.filter(p=>placed.has(p.ref)).map(p=>padXY(p,placed.get(p.ref)))
    if(!fixed.length)return null
    const [l,b,r,t]=bounds(fixed)
    return {l,b,r,t,own:pads.filter(p=>p.ref===part.ref),w:weight(pads)}
  }).filter(Boolean)
  const links=part.links.map(k=>[placed.get(k.a===part.ref?k.b:k.a),k.weight]).filter(([p])=>p)
  return p=>{
    let cost=0
    for(const term of terms){
      let {l,b,r,t}=term
      for(const pad of term.own){const [x,y]=padXY(pad,p);l=Math.min(l,x);b=Math.min(b,y);r=Math.max(r,x);t=Math.max(t,y)}
      cost+=term.w*(r-l+t-b)
    }
    for(const [q,w] of links)cost+=distance(p.mid,q.mid)*w
    return cost
  }
}

/**
 * @param data - Single-board model; mounting holes and connectors use provisional corner and edge placement.
 * @returns Legal initial and optimized metrics plus absolute footprint origins and angles, or throws without publishing partial coordinates.
 */
export function solve(data){
  const {frame,parts,rules}=data,[l,b,r,t]=frame,{edge,gap,grid}=rules
  const placed=new Map(),fixed=new Set()
  const role=p=>p.group.role
  const rank=p=>role(p)==='mounting_hole'?0:role(p)==='connector'?1:p.group.relation==='anchor'?2:role(p)==='test_point'?4:3
  const ordered=[...parts.values()].sort((a,b)=>rank(a)-rank(b)||b.area-a.area||a.ref.localeCompare(b.ref))
  const middle=center(frame),corners=[[l,b],[r,b],[r,t],[l,t]]
  let holes=0
  const placements=()=>[...placed.values()].sort((a,b)=>a.ref.localeCompare(b.ref))
  function search(part,previous,step,range){
    const cost=costOf(data,part,placed),others=[...placed.values()]
    let best=previous,min=previous?cost(previous):Infinity
    const corner=rank(part)===0?corners[holes++]:null
    if(rank(part)===0)assert.ok(corner,'More than four mounting holes require explicit coordinates')
    for(const angle of angles){
      const proto=pose(part,0,0,angle),[x0,y0,x1,y1]=proto.box
      const xmin=Math.ceil(l+edge-x0),xmax=Math.floor(r-edge-x1),ymin=Math.ceil(b+edge-y0),ymax=Math.floor(t-edge-y1)
      const cx=previous?previous.mid[0]-proto.mid[0]:0,cy=previous?previous.mid[1]-proto.mid[1]:0
      const startX=previous?Math.max(xmin,Math.round(cx)-range):xmin,startY=previous?Math.max(ymin,Math.round(cy)-range):ymin
      const endX=previous?Math.min(xmax,cx+range):xmax,endY=previous?Math.min(ymax,cy+range):ymax
      for(let x=startX;x<=endX;x+=step)for(let y=startY;y<=endY;y+=step){
        if(rank(part)===1 && (x1-x0>=y1-y0?Math.min(y-ymin,ymax-y):Math.min(x-xmin,xmax-x))>=step)continue
        const box=[x+x0,y+y0,x+x1,y+y1]
        if(others.some(q=>close(box,q.box,gap)))continue
        const p={ref:part.ref,x,y,angle,side:'top',box,mid:center(box)}
        if(legal(data,p))continue
        const score=corner?distance(p.mid,corner):cost(p)+(previous?0:distance(p.mid,middle)*0.025)
        if(score<min-1e-7){best=p;min=score}
      }
    }
    assert.ok(best,`No legal position: ${part.ref}`)
    return best
  }
  for(const part of ordered){
    placed.set(part.ref,search(part,null,grid,0))
    if(rank(part)<2)fixed.add(part.ref)
  }
  const initial=evaluate(data,placements()),history=[initial.score]
  for(let pass=0;pass<rules.passes;pass++){
    const step=Math.max(1,Math.round(grid/2**(pass+1)))
    for(const part of pass%2?ordered:ordered.toReversed()){
      if(fixed.has(part.ref))continue
      const prior=placed.get(part.ref);placed.delete(part.ref)
      placed.set(part.ref,search(part,prior,step,step*8))
    }
    history.push(evaluate(data,placements()).score)
  }
  const final=evaluate(data,placements())
  assert.ok(!initial.violations.length&&!final.violations.length&&history.every((v,i)=>!i||v<=history[i-1]+1e-5))
  return {initial,final,history,provisional:[...fixed],placements:placements().map(({ref,x,y,angle,side,box})=>({ref,x,y,angle,side,box:box.map(rounded)}))}
}
