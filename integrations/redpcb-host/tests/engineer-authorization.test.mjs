import assert from 'node:assert/strict'
import test from 'node:test'
import { registerControllerApproval, requestDelegatedWrite } from '../controller-approval.js'
import { createWriteProposals } from '../write-proposals.js'
import { askEngineerAccess, createEngineerAuthorization } from '../engineer-authorization.js'

test('only the live controller preset grants autonomy; its UI presents the external scope', async () => {
  const agent = {id:'board'}, parent = {session:{}}, scope = {action:'draw'}, generation = {}
  const exec = {agent, signal:new AbortController().signal}, tool = 'mcp__pcb__query'
  let mode = 'rededa-autonomous', answer = '本会话允许', asks = 0, steps = 0, valid = true
  const ctx = {get: () => ({current:s=> {assert.equal(s,parent.session);return mode}})}
  const authorize = createEngineerAuthorization(ctx, {controllerOf:()=>parent, current:()=>valid, confirm:(p,e,n,d)=>{
    assert.equal(p,parent);if(mode==='rededa-restricted') steps++
    if (!d.accessDetail) return true
    asks++;return answer==='本会话允许'?'session':answer==='仅此一次'?'once':false
  }})
  const details = {generation,scope,designPath:'C:/board.rpcb',args:{},external:false}
  const run = async () => Boolean(await authorize(exec,tool,details))
  assert.equal(await run(),true);assert.deepEqual([asks,steps],[0,0])
  details.external=true;assert.equal(await run(),true);assert.equal(await run(),true);assert.deepEqual([asks,steps],[1,0])
  mode='rededa-restricted';assert.equal(await run(),true);assert.equal(await run(),true);assert.deepEqual([asks,steps],[1,2])
  details.scope={action:'other'};answer='拒绝';assert.equal(await run(),false);assert.deepEqual([asks,steps],[2,3])
  answer='仅此一次';assert.equal(await run(),true);assert.equal(await run(),true);assert.deepEqual([asks,steps],[4,5])
  const held = await authorize(exec,tool,details)
  mode='danger-full-access';assert.equal(held(),false);assert.equal(await run(),false);valid=false;mode='rededa-autonomous';assert.equal(await run(),false)
})

test('session grants survive reassignment of the same action but never a different target, connection, agent or operation', async () => {
  const parent={session:{}}, agent={id:'one'}, exec={agent,signal:new AbortController().signal}
  let answer='本会话允许', asked=0
  const ctx={get:()=>({current:()=> 'rededa-autonomous'})}
  const authorize=createEngineerAuthorization(ctx,{controllerOf:()=>parent,current:()=>true,confirm:()=>{asked++;return answer==='本会话允许'?'session':false}})
  const op={scope:{action:'load'},generation:{},designPath:'C:/a.rpcb',args:{k:1},external:true}
  assert.ok(await authorize(exec,'test',op)); answer='拒绝'
  assert.ok(await authorize(exec,'test',{...op,scope:{action:'load'}}));assert.equal(asked,1)
  for(const diff of [{scope:{action:'other'}},{generation:{}},{designPath:'C:/b.rpcb'},{args:{k:2}}]) assert.equal(await authorize(exec,'test',{...op,...diff}),false)
  assert.equal(await authorize(exec,'other',op),false);assert.equal(await authorize({...exec,agent:{id:'one'}},'test',op),false);assert.equal(asked,7)
})

test('restricted external session grant is decided on the controller and never replaces the next step confirmation', async () => {
  const parent={id:'root',session:{id:'root',header:{}}}, agent={id:'child'}, signal=new AbortController().signal
  const details={generation:{},scope:{action:'import'},designPath:'C:/board.rpcb',args:{},external:true}
  const store=createWriteProposals({isCurrent:()=>true})
  let review, choices=0, approvals=0
  const ctx={agents:{get:()=>parent},effect:f=>f(),tools:{include:p=>{review=p.get('rededa_approve_write',parent)}},get:name=>({
    subagents:{sendMessage:async(child,id,blocks)=>{
      assert.equal(child,agent);assert.equal(id,parent.id)
      const proposalId=blocks[0].text.match(/proposalId=([0-9a-f-]+)/u)[1]
      assert.equal((await review.execute({proposalId},{agent:parent,signal})).status, 'approved')
    }},permissionPresets:{current:()=> 'rededa-restricted'},userQuestions:{ask:async req=>{
      choices++;assert.equal(req.agent,parent);return {answers:[{id:req.questions[0].id,selected:[req.questions[0].intent.always]}]}
    }},approval:{request:async req=>{approvals++;assert.equal(req.agent,parent);return 'allowed-once'}}
  })[name]}
  registerControllerApproval(ctx,store)
  const check=createEngineerAuthorization(ctx,{controllerOf:()=>parent,current:()=>true,confirm:(p,e,t,d)=>requestDelegatedWrite(ctx,store,p,e,t,d)})
  assert.ok(await check({agent,signal},'tool',details));assert.deepEqual([choices,approvals],[1,0])
  assert.ok(await check({agent,signal},'tool',details));assert.deepEqual([choices,approvals],[1,1])
})

test('fixed answer refuses skips, text, mismatched question IDs and multiple decisions', async () => {
  const exec={agent:{},signal:new AbortController().signal}
  for (const answer of [{id:'other',selected:['仅此一次']},{id:'engineer-access',selected:[],custom:'本会话允许'},
    {id:'engineer-access',selected:['仅此一次'],custom:'yes'},{id:'engineer-access',selected:['仅此一次','本会话允许']}]) {
    assert.equal(await askEngineerAccess({get:()=>({ask:async()=>({answers:[answer]})})},exec,'test'),false)
  }
})
