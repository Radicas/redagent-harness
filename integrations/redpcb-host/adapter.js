/** Windows RedPCB discovery and read-only identity verification. No foreground-window or last-port fallback. */
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import http from 'node:http'
import net from 'node:net'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { rededaDesignIdentity } from './identity.mjs'

const run = promisify(execFile)
const probe = fileURLToPath(new URL('./probe.ps1', import.meta.url))
const version = '2025-03-26'
const sessionPattern = /^rededa-[a-f0-9]{64}$/u
class Failure extends Error {}
function reject(reason) { throw new Failure(reason) }

/** Parse one trusted OS inventory snapshot; optional socket ports narrow it to that connection's owner. */
export async function windowsSnapshot(socket, signal) {
  if (process.platform !== 'win32') reject('unsupported')
  const args = ['-NoLogo', '-NoProfile', '-NonInteractive', '-File', probe]
  if (socket) args.push('-ServerPort', String(socket.remotePort), '-ClientPort', String(socket.localPort))
  const result = await run('pwsh.exe', args, { windowsHide: true, signal, maxBuffer: 1024 * 1024 })
  return JSON.parse(result.stdout)
}

/** Resolve the single window whose design identity matches the Session, or reject with a reason. */
export async function target(snapshot, sessionId) {
  const matches = []
  for (const row of snapshot.rows) {
    const identity = await rededaDesignIdentity(row.path)
    if (identity.id === sessionId) matches.push({ row, identity })
  }
  if (!matches.length) reject('unbound')
  if (matches.length !== 1) reject('ambiguous')
  const [{ row, identity }] = matches
  if (snapshot.rows.filter(candidate => candidate.pid === row.pid).length !== 1) reject('ambiguous')
  if (!Number.isSafeInteger(row.pid) || row.pid <= 0 || !/^\d+$/u.test(row.generation)) reject('disconnected')
  if (!Array.isArray(row.ports) || !row.ports.length) reject('disconnected')
  if (row.ports.length !== 1) reject('ambiguous')
  const [port] = row.ports
  if (!Number.isInteger(port) || port < 1 || port > 65535) reject('disconnected')
  return { row, identity, port }
}

// MCP requests cannot follow a redirect or reconnect to a replacement listener, even if an old port is recycled.
// The response cap is explicit per caller: design tool lists are far larger than one identity result.
export function transport(socket, port, maxResponseBytes = 131072) {
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 })
  let supplied = false
  agent.createConnection = (_options, cb) => {
    if (supplied || socket.destroyed) { cb(new Failure('disconnected')); return }
    supplied = true
    return socket
  }
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }
  return {
    headers, close: () => agent.destroy(),
    async rpc(method, params, id, signal) {
      signal?.throwIfAborted()
      const request = http.request({ agent, hostname: '127.0.0.1', port, path: '/mcp', method:'POST', headers, signal })
      const response = once(request, 'response')
      request.end(JSON.stringify({ jsonrpc: '2.0', method, params, id }))
      const [res] = await response
      if (res.statusCode < 200 || res.statusCode >= 300) { res.destroy(); reject('disconnected') }
      let text = ''; let bytes = 0
      res.setEncoding('utf8')
      for await (const chunk of res) {
        bytes += Buffer.byteLength(chunk)
        if (bytes > maxResponseBytes) { res.destroy(); reject('mismatch') }
        text += chunk
      }
      if (id === undefined) { if (text.trim()) reject('mismatch'); return }
      const type = res.headers['content-type']?.split(';')[0].trim()
      let messages
      if (type === 'application/json') messages = [JSON.parse(text)]
      else if (type === 'text/event-stream') messages = text.split(/\r?\n\r?\n/u).flatMap(event => {
        const lines = event.split(/\r?\n/u).filter(line => line.startsWith('data:'))
        const data = lines.map(line => line.slice(5).replace(/^ /u, '')).join('\n')
        return data.trim() ? [JSON.parse(data)] : []
      })
      else reject('unsupported')
      const replies = messages.filter(message => message?.id === id && message.jsonrpc === '2.0')
      if (replies.length !== 1 || replies[0].error || !replies[0].result) reject('unsupported')
      return { result: replies[0].result, headers: res.headers }
    },
  }
}

/** Negotiate one MCP session on a pinned transport; settle after the initialized notification. */
export async function initialize(httpTransport, { clientName, protocolVersion = version, signal }) {
  const init = await httpTransport.rpc('initialize', { protocolVersion, capabilities:{}, clientInfo:{name: clientName, version:'1'} }, 1, signal)
  if (init.result.protocolVersion !== protocolVersion) reject('unsupported')
  httpTransport.headers['MCP-Protocol-Version'] = protocolVersion
  const sid = init.headers['mcp-session-id']
  if (sid !== undefined) {
    if (typeof sid !== 'string' || !/^[\x21-\x7e]{1,256}$/u.test(sid)) reject('mismatch')
    httpTransport.headers['Mcp-Session-Id'] = sid
  }
  await httpTransport.rpc('notifications/initialized', undefined, undefined, signal)
}

/** Construct an inspector with a trusted OS inventory source; production uses the local read-only Windows probe. */
export function createInspector(snapshot) {
  return async function inspect(sessionId, callerSignal) {
    let socket, httpTransport
    const timeout = AbortSignal.timeout(25000)
    const signal = callerSignal ? AbortSignal.any([callerSignal, timeout]) : timeout
    try {
      if (!sessionPattern.test(sessionId)) reject('unbound')
      signal.throwIfAborted()
      const bound = await target(await snapshot(undefined, signal), sessionId)
      socket = net.createConnection({host:'127.0.0.1', port:bound.port, signal})
      // The socket has an idle interval during OS verification before Node's HTTP agent owns it.
      socket.on('error', () => {})
      await once(socket, 'connect', { signal })
      const tuple = { localPort:socket.localPort, remotePort:bound.port }
      async function revalidate() {
        const now = await snapshot(tuple, signal)
        const current = await target(now, sessionId)
        if (socket.destroyed || now.owner !== bound.row.pid || current.port !== bound.port || current.row.pid !== bound.row.pid
          || current.row.generation !== bound.row.generation) reject('disconnected')
      }
      await revalidate()
      httpTransport = transport(socket, bound.port)
      await initialize(httpTransport, { clientName: 'redagent-inspect', signal })
      const { result } = await httpTransport.rpc('tools/call', {name:'ecad_design_inspect_v1', arguments:{}}, 2, signal)
      const design = result.structuredContent?.design
      const filename = bound.identity.filename
      if (result.isError || design?.open !== true || typeof design.name !== 'string'
        || ![filename, filename.slice(0,-5)].some(expected => expected.toLowerCase() === design.name.toLowerCase())) reject('mismatch')
      await revalidate()
      return {status:'verified', designPath:bound.row.path, designName:design.name}
    } catch (error) {
      return { status:'unavailable', reason: callerSignal?.aborted ? 'aborted' : error instanceof Failure ? error.message : 'disconnected' }
    } finally { httpTransport?.close(); socket?.destroy() }
  }
}

/** Inspect only the design corresponding to the invoking host Session; accepts no endpoint or file overrides. */
export const inspectBoundDesign = createInspector(windowsSnapshot)
