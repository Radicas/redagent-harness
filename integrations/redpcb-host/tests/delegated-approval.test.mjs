import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import * as host from '../index.js'
import { pcbAdapter } from '../adapters/pcb.js'
import { approveOnce } from '../approval.js'

const resolve = createRequire(new URL('../../../packages/subagent/subagent/package.json', import.meta.url)).resolve
const load = name => import(pathToFileURL(resolve(name)).href)
const { Context } = await load('@deepseek-ai/cordis')
const { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } = await load('@deepseek-ai/dsh-agent-loop-testkit')
const { LlmAdapter, createUserMessage } = await load('@deepseek-ai/dsh-llm')
const { default: SessionQuery } = await load('@deepseek-ai/dsh-session-query')
const agentName = `pcb-${'b'.repeat(24)}`
const suggestion = '矩形已绘制，尚未保存。要保存当前板吗？'
const actionId = action => action === save ? 'save-pcb' : 'draw-rectangle-outline'
const childId = `rededa-${'b'.repeat(64)}`
const rootId = 'supervisor'
const draw = { rawName: 'design_draw_rectangle_create_v1', args: { layer: 'design_outline', corner1: [-30, -20], corner2: [30, 20], units: 'mm' }, prompt: 'Draw an outline.', reply: 'outline-1' }
const save = { rawName: 'ecad_file_save_v1', args: {}, prompt: 'Save this design in place without closing it.', reply: 'Saved.' }
const uuid = /[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}/iu

function provideProjectStateDomain(ctx) {
  const tables = {controllers: new Map(), projects: new Map()}
  ctx.provide('storageDomain', {open: async () => ({
    table: name => ({
      get: key => tables[name].get(key),
      entries: () => tables[name].entries(),
      keys: () => tables[name].keys(),
      get size() { return tables[name].size },
      put: async (key, value) => tables[name].set(key, value),
      delete: async key => tables[name].delete(key),
      deleteMany: async () => 0,
      update: async (key, change) => {
        const next = change(tables[name].get(key))
        tables[name].set(key, next)
        return next
      },
    }),
    close: async () => {},
  })})
}

function* say(text) {
  yield { type: 'block-start', index: 0, blockType: 'text' }
  yield { type: 'text-delta', index: 0, text }
  yield { type: 'block-end', index: 0, block: { type: 'text', text } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}
function* call(id, name, input) {
  const json = JSON.stringify(input)
  yield { type: 'block-start', index: 0, blockType: 'tool-call' }
  yield { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: json }
  yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: json } }
  yield { type: 'finish', reason: { kind: 'tool-calls' } }
}

async function scenario(t, decision, initial = draw, staged = false) {
  const editorCalls = [], prompts = [], requests = [], proposals = [], replays = new Set()
  let ready = Promise.withResolvers(), action, parent, child, oldDecision
  const eventText = m => m.content.map(b => b.text ?? '').join('\n')
  const user = text => createUserMessage({source:{kind:'user'},content:[{type:'text',text}]})
  const dir = await mkdtemp(join(tmpdir(), 'rededa-approval-'))
  const ctx = new Context()
  t.after(async () => { await ctx.fiber.dispose(); await rm(dir, { recursive: true, force: true }) })
  t.mock.method(pcbAdapter, 'discover', async id => { assert.equal(id, childId); return { designPath: 'C:/fixtures/board.rpcb' } })
  t.mock.method(pcbAdapter, 'open', async () => {
    setImmediate(ready.resolve)
    return { tools: [draw,save].map(op => ({rawName:op.rawName, inputSchema:{type:'object'}})),
      call: async (name, input) => {
        const op = [draw,save].find(op => op.rawName === name)
        assert.ok(op)
        editorCalls.push({name,input})
        return { content: [{type:'text',text:op.reply}], ...(op === save ? {structuredContent:{saved:true}} : {}) }
      }, close() { ready = Promise.withResolvers() } }
  })
  await mountAgentLoopTestDependencies(ctx, {workingDirectory: true})
  await ctx.plugin(await load('@deepseek-ai/dsh-session-persistence-jsonl'), {root: dir})
  await ctx.plugin(SessionQuery)
  await ctx.plugin((await load('@deepseek-ai/dsh-subagent')).default)
  await ctx.plugin((await load('@deepseek-ai/dsh-user-approval')).default)
  ctx.provide('workspaceRegistry', {archivedSessionIds: []})
  ctx.provide('sandboxPolicy', {overrideOf: () => undefined, resolve: () => ({mode: 'danger-full-access'})})
  provideProjectStateDomain(ctx)
  // A fresh engineer's first tool snapshot may precede editor discovery. Use a clarification
  // as the first real tool step, then let the next step receive the current schema catalog.
  ctx.tools.register({
    name: 'ask_user_question', description: 'Confirm the intended operation.', parameters: {type: 'object'},
    output: {schema: {type: 'object'}, render: () => [{type: 'text', text: 'Editor catalog available.'}]},
    execute: async (_args, exec) => {
      ctx.tools.getAll(exec.agent)
      await Promise.race([ready.promise, new Promise((_, reject) => {
        const timer = setTimeout(() => reject(Error('Mock catalog never opened')), 2000)
        ready.promise.then(() => clearTimeout(timer))
      })])
      return {answer: action.prompt}
    },
  })
  await ctx.plugin(host)
  const control = createRequire(new URL('../../../packages/subagent/tool-subagent-control/package.json', import.meta.url)).resolve('@deepseek-ai/dsh-tool-subagent-control')
  await ctx.plugin(await import(pathToFileURL(control).href))
  const loop = await mountAgentLoopTestHarness(ctx)
  const trace = []
  ctx.on('approval/request', async req => {
    prompts.push(req)
    return staged && req.reason.includes(draw.rawName) ? 'allowed-once' : decision
  })
  class Script extends LlmAdapter {
    async resolveModel(provider, model) { return {provider,id:model,name:model} }
    async *stream(req) {
      const last=req.messages.findLast(m=>m.role!=='system' && !(m.role==='user' && eventText(m).startsWith('<system-reminder>')))
      const text=eventText(last)
      trace.push([req.sessionId,last.role,text.slice(0,150)])
      assert.ok(trace.length<=38,'too many model steps')
      const id = `step-${trace.length}`
      if (req.sessionId===childId) {
        child=ctx.agents.get(childId)
        if (decision==='legacy') {
          oldDecision=await approveOnce(ctx,{agent:child,signal:req.signal,callId:'old-draw'},`mcp__pcb__${draw.rawName}`,'old write path')
          yield* say('Old route finished.');return
        }
        if (last.role==='user') {
          const op=[draw,save].find(op=>text.includes(`RedEDA action: ${actionId(op)}`))
          if (!op) {yield* say('Ready.');return}
          action=op
          requests.push({action:actionId(op),sessionId:req.sessionId,text})
        }
        if(last.role==='tool' && last.toolCallId?.startsWith('write-')) {
          if(staged && action===draw && JSON.parse(text).status==='ok') {yield* call(`notify-${id}`,'send_message',{agent:'lead',message:'矩形已绘制，尚未保存。'});return}
          yield* say('Engineer received its tool result.');return
        }
        if(last.role==='tool' && last.toolCallId?.startsWith('notify-')) {yield* say('Reported.');return}
        if(!action) {yield* say('No work.');return}
        const tools=req.tools.map(t=>t.name)
        if(!tools.includes(`mcp__pcb__${action.rawName}`)) {yield* call(id,'ask_user_question',{});return}
        assert.ok(!tools.includes(`mcp__pcb__${(action===draw?save:draw).rawName}`),'unassigned tool exposed')
        yield* call(`write-${id}`,`mcp__pcb__${action.rawName}`,action.args);return
      }
      if(last.role==='user' && last.source?.kind==='user' && (text===initial.prompt || text==='好')) {
        const op=text==='好'?save:initial
        if(text==='好') assert.ok(req.messages.some(m=>m.role==='assistant' && eventText(m)===suggestion))
        const input={agent:agentName,action:actionId(op),task:op.prompt}
        yield* call(`assign-${id}`,'rededa_assign_action',input);return
      }
      if(last.role==='user' && text.includes('rededa_approve_write')) {
        const proposalId=text.match(uuid)?.[0];assert.ok(proposalId);proposals.push(proposalId)
        yield* call(`review-${id}`,'rededa_approve_write',{proposalId});return
      }
      if(staged && last.role==='user' && text.includes('矩形已绘制，尚未保存。')) {yield* say(suggestion);return}
      if(last.role==='tool' && last.toolCallId?.startsWith('review-')) {
        const proposalId=proposals.at(-1)
        if(!replays.has(proposalId)) {replays.add(proposalId);yield* call(`replay-${id}`,'rededa_approve_write',{proposalId});return}
      }
      yield* say('Controller finished.')
    }
  }
  ctx.llm.registerAdapter(['fixture'],new Script())
  parent = await loop.create(rootId,{provider:'fixture', model:'offline'},{cwd:dir})
  ctx.subagents.registerProvider({name:'spawn', capabilities:{agentOptions:true,agentPreset:true,outputSchema:true,depthLimit:true},inheritsParentContext:false,prepareContinuable:async()=>({})})
  const run=await ctx.subagents.startActivation({parent,childId,name:agentName,label:`RedPCB project ${childId}`,provider:'spawn',cwd:dir,signal:AbortSignal.timeout(5000),delivery:'caller',maxDepth:1,prompt:[{type:'text',text:'Project ready.'}]})
  await run.result;await run.dispose()
  const events=a=>a.session.snapshotEvents()
  assert.equal(child.session.header.parentSession,parent.id)
  assert.ok(events(child).some(e=>e.type==='approval/policy' && e.data.policy==='never' && e.data.source==='delegation'))
  if(decision==='legacy') {
    assert.equal(oldDecision,false);assert.deepEqual(prompts,[]);assert.deepEqual(editorCalls,[])
    assert.deepEqual(events(child).filter(e=>e.type==='approval/decided').map(e=>e.data.outcome),['rejected']);return
  }
  const send=async text=>{
    const guard=setTimeout(()=>{try{ctx.subagents.interrupt(childId,{kind:'user'})}catch{/* stale worker */}},4000)
    try {
      parent.followup(user(text)); await parent.whenIdle();await ctx.subagents.waitForTreeWork(parent);await parent.whenIdle()
    } finally {clearTimeout(guard)}
  }
  await send(initial.prompt)
  if(staged) {
    assert.deepEqual(editorCalls,[{name:draw.rawName,input:draw.args}],JSON.stringify(trace))
    assert.ok(events(parent).some(e=>e.type==='assistant/message' && eventText(e.data.message)===suggestion),JSON.stringify(trace))
    if(decision!=='no-consent') await send('好')
  }
  const ops=staged && decision!=='no-consent'?[draw,save]:[initial]
  assert.deepEqual(requests.map(r=>r.action),ops.map(actionId),JSON.stringify(trace))
  assert.ok(requests.every(r=>r.sessionId===childId))
  for (const [i,op] of ops.entries()) {
    assert.ok(requests[i].text.includes(op.prompt),'business goal forwarded to the same project')
    assert.ok(requests[i].text.includes(op===save?'# 保存 PCB':'# 画矩形板框或轮廓'),'assigned skill body visible to the engineer')
  }
  for(const [index,op] of ops.entries()) {
    const req=prompts[index]
    assert.equal(req.agent,parent);assert.ok(req.reason.includes(childId));assert.ok(req.reason.includes('C:/fixtures/board.rpcb'));assert.ok(req.reason.includes(op.rawName));assert.ok(req.reason.includes(JSON.stringify(op.args)))
  }
  const results=a=>events(a).filter(e=>e.type==='tool/result').map(e=>({id:e.data.message.toolCallId,text:eventText(e.data.message)}))
  const assigned=results(parent).filter(r=>r.id.startsWith('assign-')).map(r=>JSON.parse(r.text))
  assert.deepEqual(assigned.map(r=>[r.status,r.sessionId]),ops.map(()=>['assigned',childId]))
  assert.equal(proposals.length,ops.length);assert.equal(prompts.length,ops.length)
  assert.deepEqual(events(parent).filter(e=>e.type==='approval/decided').map(e=>e.data.outcome),ops.map(op=>staged&&op===draw?'allowed-once':decision))
  assert.equal(events(child).filter(e=>e.type==='approval/asked').length,0)
  assert.ok(results(parent).filter(r=>r.id.startsWith('replay-')).some(r=>JSON.parse(r.text).status==='unavailable'))
  const expected=ops.filter(op=>staged&&op===draw || decision==='allowed-once').map(op=>({name:op.rawName,input:op.args}))
  assert.deepEqual(editorCalls,expected)
  const writes=results(child).filter(r=>r.id.startsWith('write-')).map(r=>JSON.parse(r.text))
  assert.deepEqual(writes.map(r=>r.status),ops.map(op=>(staged&&op===draw || decision==='allowed-once')?'ok':'unavailable'))
  if(ops.includes(save)&&decision==='allowed-once') {
    const receipt=writes.at(-1);assert.equal(receipt.structuredContent.saved,true)
    assert.equal(receipt.verification.designPath,'C:/fixtures/board.rpcb');assert.equal(receipt.verification.independentDiskCheck,false)
  }
}
for (const decision of ['legacy','rejected','allowed-once']) {
  test(`delegated engineer with never policy: ${decision}`, {timeout:10000}, async t=>scenario(t,decision))
}
test('rejecting a delegated save leaves the bound editor untouched', {timeout:10000}, t => scenario(t,'rejected',save))
test('approving a delegated save sends one in-place save, no close, and reports receipt-only evidence', {timeout:10000}, t => scenario(t,'allowed-once',save))
for (const outcome of ['no-consent','rejected','allowed-once']) {
  test(`same project: draw, suggest save, ${outcome}`, {timeout:15000}, t=>scenario(t,outcome,draw,true))
}
