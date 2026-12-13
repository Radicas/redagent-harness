import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createServer } from 'node:http'
import { once } from 'node:events'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { createInspector } from '../adapter.js'
import { rededaDesignIdentity } from '../identity.mjs'

const designPath = 'C:/pcb/123.rpcb'
const sessionId = (await rededaDesignIdentity(designPath)).id

test('Windows probe keeps the server-side socket owner and falls back on an unrecognized listener', { skip: process.platform !== 'win32' }, async () => {
  const source = fileURLToPath(new URL('../probe.ps1', import.meta.url))
  const command = `. $env:REDPCB_PROBE
$rows = @(Read-LoopbackRows @(
  ' TCP 0.0.0.0:3010 0.0.0.0:0 LISTENING 111'
  ' TCP 127.0.0.1:3010 0.0.0.0:0 LISTENING 123'
  ' TCP 127.0.0.1:3010 127.0.0.1:4900 ESTABLISHED 123'
  ' TCP 127.0.0.1:4900 127.0.0.1:3010 ESTABLISHED 444'
  ' TCP 127.0.0.1:3010 127.0.0.1:4900 TIME_WAIT 0'
))
$rows.Count
($rows | Where-Object State -eq 'Listen').OwningProcess
($rows | Where-Object { $_.State -eq 'Established' -and $_.LocalPort -eq 3010 -and $_.RemotePort -eq 4900 }).OwningProcess
$null -eq (Read-LoopbackRows @(' TCP 127.0.0.1:3010 0.0.0.0:0 LISTENING 123',' TCP 127.0.0.1:5000 0.0.0.0:0 UNKNOWN 123'))
$null -eq (Read-LoopbackRows @(' TCP 127.0.0.1:3010 truncated'))`
  const { stdout } = await promisify(execFile)('pwsh.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
    env: { ...process.env, REDPCB_PROBE: source }, windowsHide: true, timeout: 15000,
  })
  assert.deepEqual(stdout.trim().split(/\s+/u), ['3', '123', '123', 'True', 'True'])
})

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
