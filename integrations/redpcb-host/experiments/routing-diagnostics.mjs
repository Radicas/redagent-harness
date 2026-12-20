import fs from 'node:fs'
import assert from 'node:assert/strict'
const [ipcFile, manualFile, candidateFile, outFile] = process.argv.slice(2)
assert.ok(ipcFile && manualFile && candidateFile && outFile)
const ipc=fs.readFileSync(ipcFile,'utf8').split(/\r?\n/).filter(line=>/^3(?:17|27)/.test(line)).map(line=>{
  const n=line.match(/X([+-])(\d+)Y([+-])(\d+)X(\d+)Y(\d+)(?:R(\d+))?/)
  const code=line.slice(0,3),net=line.slice(3,20).trim(),ref=line.slice(20,26).trim(),pin=line.slice(27,31).trim()
  assert.ok(n&&net&&ref&&pin,line)
  return {code,net,ref,pin,x:(n[1]==='-'?-1:1)*Number(n[2])/10,y:(n[3]==='-'?-1:1)*Number(n[4])/10,width:Number(n[5])/10,height:Number(n[6])/10,rotation:Number(n[7])}
})
const connected=ipc.filter(x=>x.net!=='N/C')
assert.equal(new Set(connected.map(x=>x.ref+'.'+x.pin)).size,connected.length)
const placements = file => new Map(fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(l => /^\w+\s+\//.test(l)).map(line => {
  const [ref,x,y,angle,mirror] = line.split('/').map(s => s.trim())
  return [ref,{ x:+x, y:+y, angle:+angle, side:mirror === 'm' ? 'bottom' : 'top' }]
}))
const manual = placements(manualFile), candidate = placements(candidateFile)
function padPoint(pin,placement){
  const origin=manual.get(pin.ref),pose=placement.get(pin.ref)
  assert.ok(origin&&pose)
  let x=pin.x-origin.x,y=pin.y-origin.y
  const old=-origin.angle*Math.PI/180
  ;[x,y]=[x*Math.cos(old)-y*Math.sin(old),x*Math.sin(old)+y*Math.cos(old)]
  if(origin.side==='bottom')x=-x
  if(pose.side==='bottom')x=-x
  const a=pose.angle*Math.PI/180
  return [pose.x+x*Math.cos(a)-y*Math.sin(a),pose.y+x*Math.sin(a)+y*Math.cos(a)]
}
const netMap = new Map()
const refs = new Set()
for (const pin of connected) {
  refs.add(pin.ref)
  if (!netMap.has(pin.net)) netMap.set(pin.net,[])
  netMap.get(pin.net).push(pin.ref)
}
const points = (placement,ref) => placement.get(ref)
const pointMap = placement => new Map([...refs].map(ref => [ref,points(placement,ref)]))
function segmentsFor(placement) {
  const points = pointMap(placement), segs=[]
  const pads=Map.groupBy(connected,pin=>pin.net)
  for(const [net,rows] of pads){
    if(rows.length<2||rows.length>24)continue
    const edges=[],used=new Set([0])
    const candidates=rows.map(pin=>{const [x,y]=padPoint(pin,placement);return {ref:pin.ref,pin:pin.pin,point:{x,y}}})
    while(used.size<rows.length){
      let best=Infinity,from,to
      for(const i of used)for(let j=0;j<candidates.length;j++)if(!used.has(j)){
        const cost=Math.hypot(candidates[i].point.x-candidates[j].point.x,candidates[i].point.y-candidates[j].point.y)
        if(cost<best){best=cost;from=i;to=j}
      }
      used.add(to);edges.push({net,a:candidates[from],b:candidates[to]})
    }
    segs.push(...edges)
  }
  return segs
}
const cross=(a,b,c,d)=>{
  const orient=(p,q,r)=>(q.x-p.x)*(r.y-p.y)-(q.y-p.y)*(r.x-p.x)
  const ab1=orient(a,b,c),ab2=orient(a,b,d),cd1=orient(c,d,a),cd2=orient(c,d,b)
  return ab1*ab2<0&&cd1*cd2<0
}
function analyze(placement) {
  const segs=segmentsFor(placement), crosses=[]
  for(let i=0;i<segs.length;i++)for(let j=i+1;j<segs.length;j++){
    const a=segs[i],b=segs[j]
    if(a.net===b.net||[a.a.ref,a.b.ref].some(ref=>ref===b.a.ref||ref===b.b.ref))continue
    if(cross(a.a.point,a.b.point,b.a.point,b.b.point))crosses.push({a:a.net,b:b.net,refs:[a.a.ref,a.b.ref,b.a.ref,b.b.ref]})
  }
  const byNet=[...Map.groupBy(connected,p=>p.net)].map(([net,pads])=>{
    const used=pads.map(pin=>padPoint(pin,placement))
    const tree=segs.filter(edge=>edge.net===net).reduce((sum,edge)=>sum+Math.hypot(edge.a.point.x-edge.b.point.x,edge.a.point.y-edge.b.point.y),0)
    return {net,refs:pads.map(pin=>pin.ref),count:used.length,tree}
  }).filter(x=>x.count>1).sort((a,b)=>b.tree-a.tree)
  const angles=[...placement.values()].map(x=>x.angle)
  return {nets:byNet.length,segments:segs.length,crossings:crosses.length,crossingExamples:crosses.slice(0,30),
    treeEdges:segs.map(({net,a,b})=>({net,a:{ref:a.ref,pin:a.pin,x:a.point.x,y:a.point.y},b:{ref:b.ref,pin:b.pin,x:b.point.x,y:b.point.y}})),
    longNets:byNet.slice(0,30),angleDistribution:Object.groupBy(angles,x=>String(x)),electricalPins:connected.length}
}
const manualResult=analyze(manual), candidateResult=analyze(candidate)
const result={manual:{...manualResult,points:undefined},candidate:{...candidateResult,points:undefined},delta:{crossings:candidateResult.crossings-manualResult.crossings,longNets:candidateResult.longNets.length-manualResult.longNets.length}}
fs.writeFileSync(outFile,JSON.stringify(result,null,2),{flag:'wx'})
console.log(JSON.stringify({manual:result.manual,candidate:result.candidate,delta:result.delta}))
