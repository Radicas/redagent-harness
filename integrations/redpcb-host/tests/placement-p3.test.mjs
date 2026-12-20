import test from 'node:test'
import assert from 'node:assert/strict'
import { createProxy } from '../experiments/placement-v3-review.mjs'

function sample() {
  const ipc = [[0,1],[4,1],[1,0],[1,4],[2,2]].map(([x,y],i)=>({
    ref:`R${i}`, pin:'1', net:['H','H','V','V','N/C'][i], x:x/.0254, y:y/.0254
  }))
  const positions = ipc.map(({ref})=>({ref,x:0,y:0,angle:0,side:'top'}))
  const proxy = createProxy(ipc,new Map(positions.map(p=>[p.ref,p])))
  return proxy(positions,{trace:true})
}

test('IPC trace locates strict crossings and keeps original pad numbers',()=>{
  const result = sample()
  assert.equal(result.crossings,1)
  assert.equal(result.pads?.length,4)
  assert.deepEqual(result.pads.map(p=>p.pin),['1','1','1','1'])
  assert.deepEqual(result.hits[0].nets,['H','V'])
  assert.ok(result.hits[0].point.every(v=>Math.abs(v*.0254-1)<1e-9))
})

test('horizontal and vertical nets conserve length, including pads on outer edges',async()=>{
  const {gridFor} = await import('../experiments/placement-p3.mjs')
  const grid = gridFor(sample(),4,4,2)
  assert.deepEqual(grid.cells.map(c=>c.demand),[1,.5,.5,0])
  assert.deepEqual(grid.cells.map(c=>c.crossings),[1,0,0,0])
  assert.deepEqual(grid.cells.map(c=>c.pads),[2,1,1,0])
  assert.equal(grid.hpwl,8)
  assert.deepEqual(grid.hotspots[0].refs.map(r=>r.name),['R0','R1','R2','R3'])
  assert.throws(()=>gridFor(sample(),2,2,1),/outside/)
})

test('comparison uses one demand scale and escapes network labels',async()=>{
  const {render,gridFor} = await import('../experiments/placement-p3.mjs')
  const trace = sample()
  trace.hits[0].nets[0]='A&B<1>'
  const grid = gridFor(trace,125,90,2.5)
  const panel = {name:'V3',bottom:0,grid,crossings:1,treeMm:8}
  assert.equal(typeof render,'function')
  const svg = render([panel,panel])
  assert.match(svg,/A&amp;B&lt;1&gt;/)
  assert.equal(svg.match(/mm\/mm²/g).length,1)
  assert.doesNotMatch(svg,/NaN|undefined/)
})

test('rectangular demand uses overlap area rather than whole touched cells',async()=>{
  const {gridFor} = await import('../experiments/placement-p3.mjs')
  const pads = [[0,0],[3,3]].map(([x,y])=>({point:[x/.0254,y/.0254],net:'A'}))
  const {cells} = gridFor({pads,hits:[]},4,4,2)
  assert.deepEqual(cells.map(c=>Math.round(c.demand*6)),[4,2,2,1])
})
