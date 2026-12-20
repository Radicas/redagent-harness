import test from 'node:test'
import assert from 'node:assert/strict'
import { pose, evaluate } from '../experiments/placement-solver.mjs'
import { compareFrames, measure } from '../experiments/placement-v2.mjs'

function fixture(){
  const parts=new Map()
  for(const [prefix,role,n] of [['A','ic_or_module',2],['Q','capacitor',2],['P','test_point',8]]){
    for(let i=1;i<=n;i++){
      const ref=prefix+i,anchor=prefix==='A',child=prefix==='Q'
      const group={role,relation:anchor?'anchor':child?'strong':'unresolved',family:anchor?1:null,
        anchors:child?['A'+i]:[],hint:child?'A'+i:null}
      parts.set(ref,{ref,group,footprint:prefix,area:2400,box:[-50,-12,30,18],nets:new Set(),pads:[],links:[]})
    }
  }
  return {frame:[0,0,4000,3000],parts,nets:new Map(),links:[],rules:{edge:40,gap:15},obstacles:[]}
}

test('asymmetric footprint at 270 degrees preserves its complete vertical extent',()=>{
  const p=pose({ref:'A',box:[-50,-12,30,18]},100,200,270)
  assert.deepEqual(p.box,[88,170,118,250])
})

test('frame search skips infeasible sizes and aligns repeated local parts and probes without changing source',()=>{
  const m=fixture(),copy=structuredClone(m)
  const result=compareFrames(m,[[1,1],[80,60]])
  assert.equal(result.trials[0].status,'infeasible')
  const {placements,frame,metrics}=result.best
  assert.equal(placements.length,12)
  assert.deepEqual(evaluate({...m,frame},placements).violations,[])
  assert.equal(metrics.probeRows,1)
  assert.equal(metrics.repeatPairs,1)
  assert.equal(metrics.repeatMatched,1)
  assert.deepEqual(m,copy)
  m.parts=new Map([...m.parts].reverse())
  assert.deepEqual(compareFrames(m,[[80,60]]).best.placements,placements)
})

test('obstacles remain mandatory and unsolved frames do not publish partial layouts',()=>{
  const m=fixture();m.obstacles.push({box:m.frame,layer:'KEEP OUT'})
  assert.equal(compareFrames(m,[[80,60]]).best,null)
  assert.throws(()=>compareFrames(m,[[Infinity,90]]))
  assert.throws(()=>compareFrames(m,[[200,90]]))
})

test('pad distance uses rotated net matches and abstains on duplicate rail pins',()=>{
  const m=fixture(),a=m.parts.get('A1'),q=m.parts.get('Q1')
  q.group.reason='supply_pair_only'
  a.pads=[{net:'V',point:[20,0]},{net:'G',point:[-20,0]}]
  q.pads=[{net:'G',point:[-20,0]},{net:'V',point:[20,0]}]
  const positions=[...m.parts.keys()].map((ref,i)=>({ref,x:100+i*100,y:400,angle:270,side:'top'}))
  const [metric]=measure(m,positions).railDistances
  assert.deepEqual(metric.mm,[5.08,5.08])
  a.pads.push(a.pads[0])
  assert.deepEqual(measure(m,positions).railDistances,[])
})
