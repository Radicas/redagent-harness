import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createBindings } from '../binding.js'
import { loadBusinessCapabilities } from '../business-capabilities.js'
import { registerBindingPrompt } from '../prompt.js'

const rawName = 'ecad_file_save_v1'
const schema = { type: 'object', properties: {}, additionalProperties: false }
for (const [state, present, inputSchema, policy, message] of [
  ['not_offered', false, schema, undefined, '当前编辑器未提供'],
  ['excluded_by_policy', true, schema, [], '当前宿主策略未开放'],
  ['incompatible_schema', true, { type: 'object', properties: { path: { type: 'string' } } }, undefined, '参数与业务包不匹配'],
  ['available', true, schema, undefined, '可用'],
]) test(`save availability: ${state}`, async () => {
  let calls = 0, approvals = 0, section
  const adapter = { kind: 'pcb', defaultTools: [], discover: async () => ({designPath:'C:/test/demo.rpcb'}), open: async () => ({
    tools: present ? [{rawName,inputSchema}] : [], call: async () => { calls++; return {isError:true,content:[{type:'text',text:'disk full'}]} }, close() {},
  }) }
  const scope={action:'save',signal:new AbortController().signal}
  const bindings = createBindings({actionScope:()=>scope,actions:new Map([['save',{skills:['save-pcb']}]]),adapters:{match:()=>adapter}, capabilities:loadBusinessCapabilities(), tools:policy, authorize:async()=>{approvals++;return true}})
  const exec = {agent:{session:{id:'board'}},signal:new AbortController().signal}
  const entry = bindings.ensure('board')
  registerBindingPrompt({effect: f=>f(),systemPrompt:{section:s=>{section=s;return ()=>{}}}}, {bindings,projectSessionId:s=>s.id})
  const prompt = () => section.text({session:exec.agent.session})
  assert.match(prompt(), /绑定未就绪/)
  await setImmediate()
  assert.equal(bindings.describe('board').capabilities[0].availability,state)
  assert.ok(prompt().includes(`${rawName}): ${message}`))
  assert.equal(entry.definitions.length, state==='available'?1:0)
  if (state==='available') {
    assert.equal((await entry.definitions[0].execute({path:'C:/other.rpcb'},exec)).reason,'in_place_only')
    assert.equal(approvals,0);assert.equal(calls,0)
    const failed=await entry.definitions[0].execute({},exec)
    assert.equal(failed.status,'error');assert.equal(failed.verification,undefined);assert.equal(calls,1);assert.equal(approvals,1)
  } else { assert.equal(approvals,0);assert.equal(calls,0) }
  bindings.dispose('board')
})
