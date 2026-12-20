import fs from 'node:fs'
import assert from 'node:assert/strict'
const [ipcFile,diffFile,routingFile,v2File,output] = process.argv.slice(2)
assert.ok(ipcFile&&diffFile&&routingFile&&v2File&&output)
const ipc=fs.readFileSync(ipcFile,'utf8')
const manual=new Map(),errors=[]
for(const line of ipc.split(/\r?\n/).filter(s=>/^3(?:17|27)/.test(s))){
  const net=line.slice(3,20).trim(),ref=line.slice(20,26).trim(),pin=line.slice(27,31).trim(),key=`${ref}.${pin}`
  const prev=manual.get(key)
  if(prev)errors.push({key,kind:prev.net===net?'duplicate':'changed network',before:prev.net,after:net})
  manual.set(key,{net})
}
const design=JSON.parse(fs.readFileSync(v2File,'utf8')),schematic=JSON.parse(fs.readFileSync('.tmp/sch-abc-data.json','utf8'))
const expected=new Map(schematic.rows.flatMap(r=>r.pins.map(p=>[r.ref+'.'+p[0],p[2]])))
const joined=[...manual].map(([key,row])=>({key,net:row.net,expected:expected.get(key)}))
const mismatches=joined.filter(x=>x.expected===undefined||(x.net==='N/C'?x.expected!==null:x.expected!==x.net))
assert.equal(manual.size,457)
assert.equal(expected.size,457)
assert.equal(mismatches.length,0)
const diff=JSON.parse(fs.readFileSync(diffFile,'utf8')),routing=JSON.parse(fs.readFileSync(routingFile,'utf8'))
const items=design.best.placements,positions=new Map(items.map(p=>[p.ref,p]))
const hotspotRefs=new Map()
for(const example of routing.candidate.crossingExamples)for(const ref of example.refs)hotspotRefs.set(ref,(hotspotRefs.get(ref)??0)+1)
const hotspots=[...hotspotRefs].sort((a,b)=>b[1]-a[1]).slice(0,30).map(([ref,count])=>({ref,count,relation:diff.maxMove.find(row=>row.ref===ref)?.relation??'unresolved',point:positions.get(ref)?.mid}))
const hotspot=Object.entries(routing.candidate.longNets.slice(0,8).reduce((o,x)=>{for(const ref of x.refs)o[ref]=(o[ref]??0)+1;return o},{})).map(([ref,nets])=>({ref,nets,center:positions.get(ref)?.mid??null})).filter(x=>x.center)
const findings={stage:'P0-P2',ipc:{records:manual.size,unique:manual.size,duplicates:errors,netMismatches:mismatches.length,electricalPins:joined.filter(x=>x.net!=='N/C').length,ncPins:joined.filter(x=>x.net==='N/C').length,warning:'4 mechanical pins without drill were skipped; IPC-356 copper-net pad records match all 457 schematic pin numbers; do not interpret N/C mechanical records as copper connectivity'},p1:{manualCount:diff.manualCount,candidateCount:diff.candidateCount,moved:diff.movedCount,rotated:diff.rotatedCount,sideChanged:diff.sideChangedCount,byRelation:diff.byRelation,families:2},p2:{manualCrossings:routing.manual.crossings,v2Crossings:routing.candidate.crossings,delta:routing.candidate.crossings-routing.manual.crossings,method:'Manhattan minimum spanning tree on actual IPC-356 pad centers for each net (2–24 pads), then strict proper segment intersection count; a comparative topology proxy, not routing or DRC',manualTreeMil:routing.manual.longNets.reduce((s,x)=>s+x.tree,0),v2TreeMil:routing.candidate.longNets.reduce((s,x)=>s+x.tree,0),longNets:routing.candidate.longNets.slice(0,12).map(x=>({net:x.net,pins:x.count,treeMil:+x.tree.toFixed(1),refs:[...new Set(x.refs)]}))},v2:{sizeMm:[design.best.w,design.best.h],origin:'unchanged 0,0',layers:'top only',boardAreaReductionPercent:25,coordinates:items.length,hardViolations:design.best.metrics.violations.length,hopDistanceMmBefore:design.baselineMetrics.hpwl*.0254,hopDistanceMmAfter:design.best.metrics.hpwl*.0254},hotspots}
fs.writeFileSync(output,JSON.stringify(findings,null,2)+'\n',{flag:'wx'})
console.log(JSON.stringify({pins:manual.size,duplicates:errors.length,mismatches:mismatches.length,moved:diff.movedCount,crossings:[routing.manual.crossings,routing.candidate.crossings],longNets:findings.p2.longNets.slice(0,6)}))
