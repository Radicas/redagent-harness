import assert from 'node:assert/strict'
import test from 'node:test'
import { registerModeSelection } from '../approval.js'
import { askEngineerAccess, createEngineerAuthorization } from '../engineer-authorization.js'

test('only RedAgent preset selections on a controller set its routing mode', () => {
  let listener
  const changes = []
  registerModeSelection({ on: (name, fn) => { assert.equal(name, 'session/event'); listener = fn } },
    { setMode: async (id, mode) => { changes.push([id, mode]) } })
  const select = (session, preset) => listener(session, { type: 'permission/preset', data: { preset } })
  const controller = { id: 'root', header: {} }
  select(controller, 'rededa-restricted')
  select({ id: 'child', header: { origin: 'subagent' } }, 'rededa-autonomous')
  select({ id: 'rededa-board', header: {} }, 'rededa-autonomous')
  select(controller, 'danger-full-access')
  select(controller, 'rededa-autonomous')
  assert.deepEqual(changes, [['root', 'restricted'], ['root', 'autonomous']])
})

test('session grants survive reassignment of the same action but never a different target, connection, agent or operation', async () => {
  const parent={session:{}}, agent={id:'one'}, exec={agent,signal:new AbortController().signal}
  let answer='本会话允许', asked=0
  const ctx={get:()=>({current:()=> 'rededa-autonomous'})}
  const authorize=createEngineerAuthorization(ctx,{controllerOf:()=>parent,current:()=>true,modeOf:()=> 'autonomous',confirm:()=>{asked++;return answer==='本会话允许'?'session':false}})
  const op={scope:{action:'load'},generation:{},designPath:'C:/a.rpcb',args:{k:1},external:true}
  assert.ok(await authorize(exec,'test',op)); answer='拒绝'
  assert.ok(await authorize(exec,'test',{...op,scope:{action:'load'}}));assert.equal(asked,1)
  for(const diff of [{fileScope:'other'},{generation:{}},{designPath:'C:/b.rpcb'},{args:{k:2}}]) assert.equal(await authorize(exec,'test',{...op,...diff}),false)
  assert.equal(await authorize(exec,'other',op),false);assert.equal(await authorize({...exec,agent:{id:'one'}},'test',op),false);assert.equal(asked,7)
})

test('one-time access goes to the child in autonomous mode and to its owner in restricted mode', async () => {
  const parent={id:'root',session:{id:'root',header:{}}}, agent={id:'child'}, signal=new AbortController().signal
  const details={generation:{},scope:{action:'import'},designPath:'C:/board.rpcb',args:{},external:true}
  const owners = []
  let mode = 'autonomous', current = true
  const ctx = { get: name => name === 'userQuestions' && { ask: async req => {
    owners.push(req.agent)
    const [question] = req.questions
    return { answers: [{ id: question.id, selected: [question.intent.approve] }] }
  } } }
  const check = createEngineerAuthorization(ctx, { controllerOf: () => parent, current: () => current, modeOf: () => mode })
  const held = await check({agent,signal}, 'tool', details)
  assert.equal(held(), true)
  mode = 'restricted'
  assert.equal(held(), false)
  assert.ok(await check({agent,signal}, 'tool', details))
  assert.ok(await check({agent,signal}, 'tool', {...details, external:false}))
  current = false
  assert.equal(await check({agent,signal}, 'tool', details), false)
  assert.deepEqual(owners, [agent, parent])
})

test('fixed answer refuses skips, text, mismatched question IDs and multiple decisions', async () => {
  const exec={agent:{},signal:new AbortController().signal}
  for (const answer of [{id:'other',selected:['仅此一次']},{id:'engineer-access',selected:[],custom:'本会话允许'},
    {id:'engineer-access',selected:['仅此一次'],custom:'yes'},{id:'engineer-access',selected:['仅此一次','本会话允许']}]) {
    assert.equal(await askEngineerAccess({get:()=>({ask:async()=>({answers:[answer]})})},exec,'test'),false)
  }
})
