/** Single-side concept search. No file writes or editor access. */
import assert from 'node:assert/strict'
import { costOf, evaluate, legal, pose, padXY } from './placement-solver.mjs'

const role=p=>p.group.role
const probe=p=>role(p)==='test_point'
const rc=p=>['resistor','capacitor'].includes(role(p))
const order=(a,b)=>b.area-a.area||a.ref.localeCompare(b.ref,'en',{numeric:true})
const round=n=>Math.round(n*10)/10
const dist=(a,b)=>Math.abs(a[0]-b[0])+Math.abs(a[1]-b[1])
const uniqueAnchor=p=>p.group.hint||(p.group.anchors.length===1?p.group.anchors[0]:null)
const aligned=(a,b)=>a.angle%180===b.angle%180&&dist(a.mid,b.mid)<=260&&a.mid.some((v,i)=>Math.abs(v-b.mid[i])<=1)
const axis=(p,a)=>pose(p,0,0,a).mid
const centered=(p,x,y,a)=>{const [dx,dy]=axis(p,a);return pose(p,round(x-dx),round(y-dy),a)}

function available(model,placed,p){
  if(legal(model,p))return false
  const [x,y,u,v]=p.box,g=model.rules.gap
  for(const other of placed.values()){
    const [l,b,r,t]=other.box
    if(x<r+g&&u>l-g&&y<t+g&&v>b-g)return false
  }
  return true
}

// Resolve only unambiguous matching footprints within each repeated topology family.
function repetitions(parts){
  const families=Map.groupBy(parts.filter(p=>p.group.family),p=>p.group.family)
  const pairs=[]
  for(const roots of families.values()){
    const children=root=>Map.groupBy(parts.filter(p=>rc(p)&&uniqueAnchor(p)===root.ref&&
      (p.group.relation==='strong'||p.group.localRC)),p=>JSON.stringify([role(p),p.footprint]))
    const [first,...others]=roots,base=children(first)
    for(const root of others){
      const other=children(root)
      for(const [key,rows] of base)if(rows.length===1&&other.get(key)?.length===1){
        pairs.push({a:first.ref,b:root.ref,left:rows[0].ref,right:other.get(key)[0].ref})
      }
    }
  }
  return pairs
}

// A rail pair can be shared. Only bias a capacitor when both pads have one exact peer on the hinted device.
function railTargets(model,part,placed){
  const {hint,reason}=part.group
  if(role(part)!=='capacitor'||reason!=='supply_pair_only'||!hint||!placed.has(hint)||part.pads.length!==2)return []
  const result=[]
  for(const pad of part.pads){
    const matches=model.parts.get(hint).pads.filter(p=>p.net===pad.net)
    if(matches.length!==1)return []
    result.push({pad,point:padXY(matches[0],placed.get(hint))})
  }
  return result
}

/** Return comparable metrics for a full assignment, including previously generated trials. */
export function measure(model,placements){
  const check=evaluate(model,placements),parts=[...model.parts.values()].sort(order)
  const map=new Map(placements.map(q=>[q.ref,pose(model.parts.get(q.ref),q.x,q.y,q.angle)]))
  const passives=parts.filter(rc).map(p=>map.get(p.ref))
  const alignedCount=passives.filter(p=>passives.some(q=>p!==q&&aligned(p,q))).length
  const pairs=repetitions(parts)
  const repeatMatched=pairs.filter(({a,b,left,right})=>{
    const [u,v,p,q]=[a,b,left,right].map(key=>map.get(key))
    return u.angle===v.angle&&p.angle===q.angle&&p.mid.every((val,i)=>Math.abs(val-u.mid[i]-q.mid[i]+v.mid[i])<=1)
  }).length
  const [l,b,r,t]=model.frame,area=(r-l)*(t-b)
  const cells=Array(12).fill(0)
  for(const p of map.values()){
    for(let i=0;i<12;i++){
      const x=l+(i%4)*(r-l)/4,y=b+Math.floor(i/4)*(t-b)/3
      cells[i]+=Math.max(0,Math.min(p.box[2],x+(r-l)/4)-Math.max(p.box[0],x))*Math.max(0,Math.min(p.box[3],y+(t-b)/3)-Math.max(p.box[1],y))*12/area
    }
  }
  const fill=parts.reduce((sum,p)=>sum+p.area,0)/area
  const railDistances=[]
  for(const p of parts){
    const goals=railTargets(model,p,map)
    if(goals.length)railDistances.push({ref:p.ref,anchor:p.group.hint,mm:goals.map(({pad,point})=>{
      const [x,y]=padXY(pad,map.get(p.ref));return Math.hypot(x-point[0],y-point[1])*.0254
    })})
  }
  return {...check,railDistances,fill,peak:Math.max(...cells),imbalance:Math.sqrt(cells.reduce((s,n)=>s+(n-fill)**2,0)/12),
    alignedCount,passives:passives.length,probeRows:new Set(parts.filter(probe).map(p=>Math.round(map.get(p.ref).mid[1]))).size,
    repeatPairs:pairs.length,repeatMatched}
}

function build(model,width,height){
  const {parts,rules}=model,placed=new Map(),sorted=[...parts.values()].sort(order)
  const [x0,y0]=model.frame,edge=rules.edge+1
  const put=q=>placed.set(q.ref,q)
  const targets=new Map(),familyRoots=sorted.filter(p=>p.group.family)
  const target=(p,x,y,a)=>targets.set(p.ref,[x0+x,y0+y,a])
  const corners=[[0,0],[width,0],[width,height],[0,height]]
  const holes=sorted.filter(p=>role(p)==='mounting_hole')
  if(holes.length>4)return {failed:'mounting pattern required'}
  for(const [i,p] of holes.entries()){
    const [x,y]=corners[i],dx=(p.box[2]-p.box[0])/2+edge+15,dy=(p.box[3]-p.box[1])/2+edge+15
    const q=centered(p,x0+(x?x-dx:dx),y0+(y?y-dy:dy),0)
    if(!available(model,placed,q))return {failed:p.ref}
    put(q)
  }
  const connectors=sorted.filter(p=>role(p)==='connector')
  for(const [i,p] of connectors.entries()){
    const magnetic=sorted.some(other=>role(other)==='multi_pin_magnetic'&&[...p.nets].filter(n=>other.nets.has(n)).length>=2)
    const left=i===0&&!magnetic
    const a=magnetic?270:left?90:0
    const {box:[l,b,r,t]}=pose(p,0,0,a)
    if(magnetic||left)target(p,left?edge+(r-l)/2:width-edge-(r-l)/2,height*.5,a)
    else {
      const bus=sorted.some(other=>role(other)==='ethernet_controller'&&[...p.nets].filter(n=>other.nets.has(n)).length>=3)
      target(p,width*(bus ? .74 : .36),height-edge-(t-b)/2,a)
    }
  }
  for(const [i,p] of sorted.filter(p=>role(p)==='power_conversion'&&p.area>300000).entries())target(p,width*(.25+.26*i),height*.66,180)
  for(const [i,p] of familyRoots.entries())target(p,width*.19,height*.18+i*320,270)
  const hints={ethernet_controller:[.74,.5,180],multi_pin_magnetic:[.85,.5,270],clock_related:[.66,.5,0],
    common_mode_candidate:[.38,.17,90],ic_or_module:[.2,.39,0],power_conversion:[.72,.33,0]}
  for(const p of sorted)if(!targets.has(p.ref)&&p.group.relation==='anchor'){
    const [x,y,a]=hints[role(p)]??[.5,.5,0];target(p,width*x,height*y,a)
  }
  const pairs=repetitions(sorted),paired=new Set(pairs.flatMap(p=>[p.left,p.right]))
  function priority(p){
    if(role(p)==='connector')return 0
    if(targets.has(p.ref))return 1
    if(paired.has(p.ref))return 2
    if(probe(p))return 5
    // Claim space beside uniquely matched power pads before unrelated bulk parts fill the edge.
    if(p.area<10000&&role(p)==='capacitor'&&p.group.reason==='supply_pair_only'&&
      parts.get(p.group.hint)?.group.role==='power_conversion')return 2.5
    if(p.area>20000)return 3
    if(role(p)==='capacitor'&&p.group.reason==='supply_pair_only'&&p.group.hint)return 3.5
    return 4
  }
  const todo=sorted.filter(p=>!placed.has(p.ref)).sort((a,b)=>priority(a)-priority(b)||order(a,b))
  const cluster=(p)=>{
    const parent=placed.get(uniqueAnchor(p))
    if(parent)return parent.mid
    const peers=[]
    for(const net of p.nets){
      const pads=model.nets.get(net)
      if(pads.length<=8)for(const pad of pads)if(placed.has(pad.ref))peers.push(placed.get(pad.ref).mid)
    }
    return peers.length?[0,1].map(i=>peers.reduce((s,q)=>s+q[i],0)/peers.length):[x0+width*.48,y0+height*.4]
  }
  const probes=todo.filter(probe)
  // Open local probe rows on demand. A single peripheral strip can stretch every test net.
  const pitch=Math.ceil(Math.max(80,...probes.map(p=>Math.max(p.box[2]-p.box[0],p.box[3]-p.box[1])+rules.gap+1)))
  const slots=[]
  for(let y=pitch;y<height;y+=pitch*3)for(let x=pitch;x<width;x+=pitch)slots.push([x0+x,y0+y])
  function arrangeProbes(){
    const used=new Map()
    for(const p of probes){
      const goal=cluster(p),cost=costOf(model,p,placed)
      let best=Infinity,choice
      for(const [x,y] of slots){
        const q=centered(p,x,y,0)
        if(!available(model,placed,q))continue
        const delta=used.has(y)?Math.min(...used.get(y).map(v=>Math.abs(v-x))):Infinity
        const val=cost(q)+dist(q.mid,goal)*.1+(delta<=pitch?0:delta<Infinity?160:380)
        if(val<best){choice=q;best=val}
      }
      if(choice){
        put(choice)
        const [x,y]=choice.mid.map(round)
        if(!used.has(y))used.set(y,[])
        used.get(y).push(x)
      }
    }
  }
  let reserved=false
  for(const p of todo){
    if(!reserved&&probe(p)){arrangeProbes();reserved=true}
    if(placed.has(p.ref))continue
    const fixed=targets.get(p.ref),goal=fixed??cluster(p),cost=costOf(model,p,placed)
    const rails=railTargets(model,p,placed)
    const pair=pairs.find(k=>k.left===p.ref||k.right===p.ref)
    const sibling=pair&&parts.get(pair.left===p.ref?pair.right:pair.left)
    const origin=placed.get(uniqueAnchor(p)),other=sibling&&placed.get(uniqueAnchor(sibling))
    let best=Infinity,choice,twin
    for(const a of fixed?[fixed[2]]:[0,180,90,270]){
      const dx=role(p)==='connector'&&a!==0,dy=role(p)==='connector'&&a===0
      const step=40,proto=pose(p,0,0,a)
      const [u,v]=proto.mid
      for(let x=dx?goal[0]:x0+60;x<x0+width;x+=dx?width:step)for(let y=dy?goal[1]:y0+60;y<y0+height;y+=dy?height:step){
        const proximity=Math.abs(x-goal[0])+Math.abs(y-goal[1])
        let score=fixed?proximity:proximity*.7+(a%180?100:0)
        if(fixed&&score>best)continue
        const X=round(x-u),Y=round(y-v)
        const q={ref:p.ref,x:X,y:Y,angle:a,side:'top',mid:[X+u,Y+v],box:proto.box.map((n,i)=>n+(i%2?Y:X))}
        if(!available(model,placed,q))continue
        let match
        if(sibling&&!placed.has(sibling.ref)&&other&&origin){
          match=centered(sibling,x+other.mid[0]-origin.mid[0],y+other.mid[1]-origin.mid[1],a)
          put(q);const ok=available(model,placed,match);placed.delete(p.ref)
          if(!ok)continue
        }
        if(!fixed){
          score+=cost(q)
          for(const {pad,point} of rails)score+=2*dist(padXY(pad,q),point)
          if(score>best+220)continue
          if(rc(p))for(const v of placed.values())if(rc(parts.get(v.ref))&&aligned(q,v)){score-=220;break}
        }
        if(score<best){best=score;choice=q;twin=match}
      }
    }
    if(!choice)return {failed:p.ref}
    put(choice);if(twin)put(twin)
  }
  const placements=[...placed.values()]
  const metrics=measure(model,placements)
  assert.equal(metrics.violations.length,0,'Search disagrees with independent validation')
  return {placements,metrics,provisional:[...holes,...connectors].map(p=>p.ref)}
}

/** Compare explicitly supplied width/height pairs (mm) without changing the source model. */
export function compareFrames(model,sizes){
  const [l,b,r,t]=model.frame
  let best=null
  const trials=[]
  for(const [w,h] of sizes){
    const width=round(w/.0254),height=round(h/.0254)
    assert.ok(width>0&&height>0&&width<=r-l+.1&&height<=t-b+.1,'Invalid or expanded frame')
    const frame=[l,b,round(l+width),round(b+height)]
    const result=build({...model,frame},width,height)
    if(result.failed){trials.push({w,h,status:'infeasible',failed:result.failed});continue}
    const {metrics:m}=result
    const score=m.score/1000+Math.abs(m.fill-.38)*180+m.imbalance*100+Math.max(0,m.peak-.8)*200+
      40*(1-m.alignedCount/Math.max(1,m.passives))+10*(m.repeatPairs-m.repeatMatched)+2*m.probeRows
    trials.push({w,h,status:'candidate',score,metrics:m})
    if(!best||score<best.score)best={...result,frame,w,h,score}
  }
  return {best,trials}
}
