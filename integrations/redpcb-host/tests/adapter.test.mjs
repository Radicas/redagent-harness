import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import test from 'node:test'
import { createInspector } from '../adapter.js'
import { rededaDesignIdentity } from '../identity.mjs'

const designPath = 'C:/pcb/123.rpcb'
const sessionId = (await rededaDesignIdentity(designPath)).id

test('inspect verifies ownership before sending any RPC; a different editor receives no calls', async t => {
  const messages = []
  let responseName = '123', responseId = 2, closeAfterInit = false
  const server = createServer(async (req, res) => {
    let body = ''; for await (const chunk of req) body += chunk
    const msg = JSON.parse(body); messages.push(msg.method)
    if (msg.method === 'initialize') {
      if (closeAfterInit) res.setHeader('Connection', 'close')
      res.setHeader('Mcp-Session-Id', 'fixture')
      res.setHeader('Content-Type','application/json')
      return res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: {protocolVersion: '2025-03-26'} }))
    }
    assert.equal(req.headers['mcp-session-id'], 'fixture')
    if (msg.method === 'notifications/initialized') { res.writeHead(202); return res.end() }
    assert.deepEqual(msg.params, { name:'ecad_design_inspect_v1', arguments:{} })
    res.setHeader('Content-Type','text/event-stream')
    res.end('data: \nid: 0\nretry: 1000\n\nevent: message\ndata: '+JSON.stringify({jsonrpc:'2.0',id:responseId,result:{structuredContent:{design:{name:responseName,open:true}}}})+'\n\n')
  }); server.listen(0,'127.0.0.1'); await once(server,'listening'); t.after(()=>server.close())
  const port = server.address().port
  const a = { path:designPath, pid:101, generation:'10000', ports:[port] }
  let wrongTargetCalls = 0
  const other = createServer((_req,res)=>{wrongTargetCalls++; res.writeHead(500).end()})
  other.listen(0,'127.0.0.1'); await once(other,'listening'); t.after(()=>other.close())
  const b = { ...a, path:'C:/pcb/321.rpcb', pid:102, ports:[other.address().port] }
  const mock = (rows, confirm=()=>true) => createInspector(async (socket)=>({rows, owner:socket && confirm()?101:0}))
  assert.deepEqual(await mock([b,a])(sessionId),{status:'verified',designPath,designName:'123'})
  assert.deepEqual(messages.splice(0),['initialize','notifications/initialized','tools/call'])
  for(const [inspect, expected] of [[mock([b]),'unbound'], [mock([a,{...a,pid:103}]),'ambiguous'],[mock([a,{...b,pid:101}]),'ambiguous'],[mock([{...a,ports:[port,port+1]}]),'ambiguous'], [mock([a],()=>false),'disconnected']]){
    assert.deepEqual(await inspect(sessionId),{status:'unavailable',reason:expected}); assert.deepEqual(messages,[])
  }
  responseName = '321'
  assert.deepEqual(await mock([a,b])(sessionId),{status:'unavailable',reason:'mismatch'})
  responseName = '123'; responseId = 3
  assert.deepEqual(await mock([a])(sessionId),{status:'unavailable',reason:'unsupported'})
  responseId = 2; closeAfterInit = true; messages.length=0
  assert.deepEqual(await mock([a])(sessionId),{status:'unavailable',reason:'disconnected'})
  assert.deepEqual(messages.splice(0),['initialize'])
  assert.deepEqual(await mock([a])(sessionId, AbortSignal.abort()),{status:'unavailable',reason:'aborted'})
  let calls=0
  const replaced=createInspector(async (socket)=>({rows:[++calls===1?a:{...a,generation:'20000'}],owner:socket?101:0}))
  assert.deepEqual(await replaced(sessionId),{status:'unavailable',reason:'disconnected'});assert.deepEqual(messages,[])
  assert.equal(wrongTargetCalls,0)
})
