import assert from 'node:assert/strict'
import test from 'node:test'
import { createWriteProposals } from '../write-proposals.js'

function fixture(options = {}) {
  let clock = 0
  const action = {child:{id:'worker'},parent:{id:'controller'},generation:{},tool:'draw',designPath:'C:/test.rpcb',args:{width:60,corners:[[0,0],[60,40]]}}
  const store = createWriteProposals({isCurrent:()=>true, now:()=>clock,ttlMs:300000,...options})
  return {store,action,advance:ms=>{clock+=ms}}
}

test('approval wakes the held call; the reviewed arguments can be consumed exactly once',async()=>{
  const {store,action}=fixture()
  const p=store.prepare(action)
  assert.equal(p.status,'approval_required')
  const reordered={...action,args:{corners:action.args.corners,width:60}}
  assert.equal(store.prepare(reordered).reason,'proposal_busy')
  assert.equal(await store.waitForDecision(p.proposalId,{...action.child}),false)
  const waiting=store.waitForDecision(p.proposalId,action.child)
  assert.equal(store.consume(p.proposalId,action).status,'unavailable')
  assert.equal((await store.approve({...action.parent},p.proposalId,()=>assert.fail())).status,'unavailable')
  assert.equal((await store.approve(action.parent,p.proposalId,async request=>{
    assert.equal(request.child,action.child); assert.deepEqual(request.args,action.args); request.args.width=6;return true
  })).status,'approved')
  assert.equal(await waiting,true)
  assert.equal((await store.approve(action.parent,p.proposalId,()=>assert.fail())).status,'unavailable')
  assert.equal(store.prepare(reordered).reason,'proposal_busy')
  for(const change of [{child:{...action.child}},{parent:{...action.parent}},{generation:{}},{tool:'save'},{designPath:'other'},{args:{width:61,corners:action.args.corners}}])assert.equal(store.consume(p.proposalId,{...action,...change}).status,'unavailable')
  assert.deepEqual(store.consume(p.proposalId,reordered),{status:'authorized',args:action.args})
  assert.equal(store.consume(p.proposalId,reordered).status,'unavailable')
  const retry=store.prepare(action);assert.equal(retry.status,'approval_required');assert.notEqual(retry.proposalId,p.proposalId);store.clear()
})

test('refusal, throwing and nonboolean decisions wake the waiting child without a grant',async()=>{
  const {store,action}=fixture()
  for(const value of [false,'allowed-once',new Error('audit failed')]){
    const p=store.prepare(action),decision=Promise.withResolvers()
    const waiting=store.waitForDecision(p.proposalId,action.child)
    const vote=store.approve(action.parent,p.proposalId,()=>decision.promise)
    assert.equal((await store.approve(action.parent,p.proposalId,()=>assert.fail())).status,'unavailable')
    if(value instanceof Error)decision.reject(value);else decision.resolve(value)
    assert.equal((await vote).status,'unavailable');assert.equal(await waiting,false)
    assert.equal(store.consume(p.proposalId,action).status,'unavailable')
  }
})

test('expiry, teardown and cancellation withdraw the open question even when the answerer never settles',async()=>{
  for(const stop of [f=>f.advance(300000),f=>f.store.disposeAgent(f.action.child),f=>f.store.disposeAgent(f.action.parent),f=>f.store.disposeGeneration(f.action.generation),f=>f.store.clear(),f=>f.input.abort(),f=>f.waitSignal.abort(),f=>{f.live=false}]){
    const f=fixture({isCurrent:()=>f.live});f.live=true;f.input=new AbortController();f.waitSignal=new AbortController()
    const p=f.store.prepare(f.action,f.input.signal)
    let questionSignal
    const vote=f.store.approve(f.action.parent,p.proposalId,q=>{questionSignal=q.signal;return new Promise(()=>{})})
    const waiting=f.store.waitForDecision(p.proposalId,f.action.child,f.waitSignal.signal)
    stop(f);assert.equal(f.store.consume(p.proposalId,f.action).status,'unavailable')
    assert.equal(questionSignal.aborted,true);assert.equal(await waiting,false);assert.equal((await vote).status,'unavailable')
  }
})

test('a late answer for a disposed design cannot approve the replacement proposal', async () => {
  const {store,action}=fixture(),old=store.prepare(action),late=Promise.withResolvers()
  const previous=store.approve(action.parent,old.proposalId,()=>late.promise)
  store.disposeGeneration(action.generation)
  const replacement={...action,generation:{}},fresh=store.prepare(replacement)
  late.resolve(true)
  assert.equal((await previous).status,'unavailable')
  assert.equal(store.consume(fresh.proposalId,replacement).status,'unavailable')
  assert.equal((await store.approve(action.parent,fresh.proposalId,()=>true)).status,'approved')
  assert.equal(await store.waitForDecision(fresh.proposalId,action.child),true)
  store.disposeAgent(action.child)
  assert.equal(store.consume(fresh.proposalId,replacement).status,'unavailable')
})

test('an abandoned proposal expires without a subsequent request',async()=>{
  const {store,action}=fixture({now:()=>performance.now(),ttlMs:15})
  const timer=setTimeout(()=>{},2000)
  try {const p=store.prepare(action);assert.equal(await store.waitForDecision(p.proposalId,action.child),false)}finally{clearTimeout(timer);store.clear()}
})

test('bounded entries and JSON snapshots; cancelled child cannot propose or claim',async()=>{
  const {store,action,advance}=fixture({maxEntries:1})
  for(const args of [{x:Infinity},{missing:undefined},{body:'x'.repeat(80*1024)}])assert.equal(store.prepare({...action,args}).status,'unavailable')
  assert.equal(store.prepare(action,AbortSignal.abort()).status,'unavailable')
  const c=new AbortController(),p=store.prepare(action,c.signal)
  assert.equal(store.prepare({...action,tool:'other'}).reason,'proposal_capacity')
  await store.approve(action.parent,p.proposalId,()=>true);c.abort()
  assert.equal(store.consume(p.proposalId,action).status,'unavailable')
  const second=store.prepare(action);advance(300000);assert.notEqual(store.prepare(action).proposalId,second.proposalId);store.clear()
})
