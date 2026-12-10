import assert from 'node:assert/strict'
import test from 'node:test'
import { createActionHandoffs } from '../action-handoff.js'
import { loadBusinessCapabilities } from '../business-capabilities.js'

test('only exact controller delivery to a catalogued, unarchived PCB child activates a handoff', async () => {
  const id=`rededa-${'a'.repeat(64)}`, name=`pcb-${'a'.repeat(24)}`
  const parent={id:'main',session:{id:'main',header:{}}}, child={id,session:{id,header:{origin:'subagent',parentSession:'main'}}}
  const catalog=[{id,name,label:`RedPCB project ${id}`,mode:'continuable'}], archived=[]
  const agents=new Map([[parent.id,parent]])
  let provider, emit, message, fail=false
  const ctx={agents:{get:key=>agents.get(key)},tools:{include:p=>{provider=p}},sessionProjections:{snapshot:()=>({values:{subagentCatalog:catalog}})}, workspaceRegistry:{archivedSessionIds:archived},
    subagents:{sendMessage:async(p,target,blocks)=>{assert.equal(p,parent); assert.equal(target,id); if(fail)throw Error('offline'); message=blocks; return 'msg'}},
    effect: mount=>mount(), on: (event,listener)=>{assert.equal(event,'session/event');emit=listener},
  }
  const router=createActionHandoffs(ctx, loadBusinessCapabilities());router.register(ctx,a=>a===child)
  const definition=provider.get('rededa_assign_action',parent), exec={agent:parent,signal:new AbortController().signal}
  const args={agent:name,action:'save-pcb',task:'Save only; keep open.'}
  assert.equal(provider.get('rededa_assign_action',child),undefined)
  assert.equal((await definition.execute(args,{...exec,agent:{...parent}})).reason,'not_controller')
  archived.push(id);assert.equal((await definition.execute(args,exec)).reason,'not_project_child');archived.pop()
  catalog.push({...catalog[0]});assert.equal((await definition.execute(args,exec)).reason,'not_project_child');catalog.pop()
  assert.equal((await definition.execute({...args,action:'delete-board'},exec)).reason,'invalid_action')
  assert.equal((await definition.execute(args,exec)).status,'assigned');assert.ok(message[2].text.includes('保存 PCB'))
  agents.set(id,child)
  const commit=(sender,blocks)=>emit(child.session,{type:'user/message',data:{source:{kind:'agent-message',senderSessionId:sender},content:[{text:'relay'},...blocks]}})
  commit('other',message);commit(parent.id,[{text:'RedEDA action: save-pcb'}]);assert.equal(router.get(child),undefined)
  commit(parent.id,message);const scope=router.get(child);assert.equal(scope.action,'save-pcb')
  fail=true;assert.equal((await definition.execute({...args,action:'draw-rectangle-outline'},exec)).reason,'handoff_unavailable')
  assert.equal(scope.signal.aborted,true);commit(parent.id,message);assert.equal(router.get(child),undefined)
})

test('assignment waits for the verified design binding and never delivers an unbound task', async () => {
  const id=`rededa-${'b'.repeat(64)}`, name=`pcb-${'b'.repeat(24)}`
  const parent={id:'main',session:{id:'main',header:{}}}, child={id,session:{id,header:{origin:'subagent',parentSession:'main'}}}
  const catalog=[{id,name,label:`RedPCB project ${id}`,mode:'continuable'}]
  const agents=new Map([[parent.id,parent],[id,child]])
  let provider, message, ready=false, waits=0
  const ctx={agents:{get:key=>agents.get(key)},tools:{include:p=>{provider=p}},sessionProjections:{snapshot:()=>({values:{subagentCatalog:catalog}})}, workspaceRegistry:{archivedSessionIds:[]},
    subagents:{sendMessage:async(p,target,blocks)=>{message=blocks;return 'msg'}},
    effect:mount=>mount(), on:()=>{},
  }
  const router=createActionHandoffs(ctx, loadBusinessCapabilities(), { awaitBinding: async (sessionId, signal) => { waits++; assert.equal(sessionId,id); assert.ok(signal); return ready } })
  router.register(ctx,a=>a===child)
  const definition=provider.get('rededa_assign_action',parent), exec={agent:parent,signal:new AbortController().signal}
  const args={agent:name,action:'save-pcb',task:'Save only; keep open.'}
  assert.equal((await definition.execute(args,exec)).reason,'binding_not_ready')
  assert.equal(message,undefined);assert.equal(router.get(child),undefined)
  ready=true
  assert.equal((await definition.execute(args,exec)).status,'assigned')
  assert.ok(message[2].text.includes('保存 PCB'));assert.equal(waits,2)
})
