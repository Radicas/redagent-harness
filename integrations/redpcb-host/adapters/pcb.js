/** RedPCB adapter: find this Session's editor process, verify the design over the same connection, and bridge its MCP tools. */
import { once } from 'node:events'
import net from 'node:net'
import { initialize, target, transport, windowsSnapshot } from '../adapter.js'

const identityTool = 'ecad_design_inspect_v1'
const maxToolPages = 20
// A cancelled request may still receive a reply. Never wait indefinitely on an abandoned HTTP exchange.
const cancelledResponseGraceMs = 60_000
// A design exposes hundreds of tools; one page of their schemas is far larger than an identity result.
const maxToolListBytes = 8 * 1024 * 1024

/**
 * @param design - editor identity from the bound connection.
 * @param designPath - document verified by the host.
 * @returns whether the editor reports this open file, with or without the .rpcb suffix.
 */
export function designMatches(design, designPath) {
  const filename = designPath.split(/[\\/]/u).pop() ?? ''
  return design?.open === true && typeof design.name === 'string' && design.name.length > 0
    && [filename, filename.replace(/\.rpcb$/iu, '')].some(expected => expected.toLowerCase() === design.name.toLowerCase())
}

async function listTools(connection, takeId, signal) {
  const tools = []
  let cursor
  for (let page = 0; page < maxToolPages; page += 1) {
    const response = await connection.rpc('tools/list', cursor === undefined ? {} : { cursor }, takeId(), signal)
    const result = response.result
    if (!Array.isArray(result?.tools)) throw new Error('unsupported')
    for (const tool of result.tools) {
      if (typeof tool?.name !== 'string' || tool.name.length === 0) throw new Error('mismatch')
      tools.push({
        rawName: tool.name,
        description: typeof tool.description === 'string' ? tool.description : '',
        inputSchema: tool.inputSchema ?? { type: 'object' },
        // MCP annotations are the only authored read/write signal; an unannotated tool is treated as mutating.
        readOnly: tool.annotations?.readOnlyHint === true,
      })
    }
    if (typeof result.nextCursor !== 'string' || result.nextCursor.length === 0) return tools
    cursor = result.nextCursor
  }
  throw new Error('unsupported')
}

// These observational operations are also exposed by the default discovery policy.
// Only calls that cannot change the design belong here; configuration sessions are declared free by the package instead.
const approvalFreeTools = Object.freeze(['bridge_ping_v1', 'ecad_design_inspect_v1', 'report_tool_status', 'ecad_objects_list_v1',
  'ecad_objects_selected_v1', 'ecad_objects_describe_v1', 'ecad_objects_inspect_v1', 'ecad_objects_validate_v1',
  'ecad_objects_children_v1', 'design_findbyname_query_v1', 'design_findbyname_info_v1',
  'design_draw_line_layers_inspect_v1', 'design_setting_design_inspect_v1', 'design_copper_merge_check_v1',
  'design_copper_merge_status_v1', 'design_copper_rect_cc_inspect_v1', 'design_copper_rect_cc_status_v1',
  'inspect_silkscreen_check', 'design_board_loops_inspect_v1', 'ecad_display_zoom_inspect_v1', 'ecad_display_zoom_fit_v1',
  'get_netlist_import_options', 'get_plc_ntl_comps_options', 'get_plc_ntl_comps_display_info',
  'get_gerber_export_defaults', 'plctxt_usage', 'get_auto_center_align_infos'])

export const pcbAdapter = {
  approvalFreeTools,
  externalQueries: ['pindelay_export_list_components', 'pindelay_import_list_components'],
  kind: 'pcb',
  label: 'RedPCB',
  // A design offers hundreds of tools; only this read-only, task-relevant set reaches a conversation by default.
  defaultTools: [
    ...approvalFreeTools,
    'pindelay_export_list_components',
    'pindelay_import_list_components',
    'inspect_silkscreen_check',
  ],
  recognizes(sessionId) {
    return typeof sessionId === 'string' && /^rededa-[a-f0-9]{64}$/u.test(sessionId)
  },

  /** Locate the editor process, connect to the verified port, and return the endpoint with its revalidation check. */
  async discover(sessionId, signal) {
    const bound = await target(await windowsSnapshot(undefined, signal), sessionId)
    signal?.throwIfAborted()
    const socket = net.createConnection({ host: '127.0.0.1', port: bound.port })
    // The socket has an idle interval during OS verification before Node's HTTP agent owns it.
    socket.on('error', () => {})
    async function revalidate(callSignal) {
      const tuple = { localPort: socket.localPort, remotePort: bound.port }
      const now = await windowsSnapshot(tuple, callSignal)
      const current = await target(now, sessionId)
      if (socket.destroyed || now.owner !== bound.row.pid || current.port !== bound.port
        || current.row.pid !== bound.row.pid || current.row.generation !== bound.row.generation) {
        throw new Error('disconnected')
      }
    }
    try {
      await once(socket, 'connect', { signal })
      await revalidate(signal)
    } catch (error) {
      socket.destroy()
      throw error
    }
    return {
      designPath: bound.row.path,
      pid: bound.row.pid,
      generation: bound.row.generation,
      port: bound.port,
      socket,
      revalidate,
    }
  },

  /** Initialize the MCP session, verify the design on that same connection, then list its tools. */
  async open(endpoint, signal) {
    const connection = transport(endpoint.socket, endpoint.port, maxToolListBytes)
    let nextId = 2
    const takeId = () => nextId++
    try {
      await initialize(connection, { clientName: 'redagent-project', signal })
      const verified = await connection.rpc('tools/call', { name: identityTool, arguments: {} }, takeId(), signal)
      if (verified.result?.isError === true || !designMatches(verified.result?.structuredContent?.design, endpoint.designPath)) {
        throw new Error('mismatch')
      }
      const tools = await listTools(connection, takeId, signal)
      signal?.throwIfAborted()
      let pending = Promise.resolve()
      let closed = false
      function close() {
        closed = true
        connection.close()
        endpoint.socket.destroy()
      }
      return {
        tools,
        /** Verify the endpoint still serves this design before every call, then forward the raw MCP call. */
        async call(rawName, args, callSignal, preflight) {
          callSignal?.throwIfAborted()
          let dispatched = false, drainTimer
          const operation = pending.then(async () => {
            if (closed) throw new Error('disconnected')
            callSignal?.throwIfAborted()
            await endpoint.revalidate(callSignal)
            callSignal?.throwIfAborted()
            // Once sent, cancellation cannot undo an editor operation. Drain its response on the pinned socket.
            if (closed || preflight && !await preflight()) throw new Error('disconnected')
            callSignal?.throwIfAborted()
            dispatched = true
            try {
              const response = await connection.rpc('tools/call', { name: rawName, arguments: args ?? {} }, takeId())
              return response.result
            } finally { clearTimeout(drainTimer) }
          })
          pending = operation.catch(() => {})
          if (!callSignal) return operation
          const stopped = Promise.withResolvers()
          const abort = () => {
            if (dispatched) drainTimer = setTimeout(close, cancelledResponseGraceMs).unref()
            stopped.reject(callSignal.reason)
          }
          callSignal.addEventListener('abort', abort, { once: true })
          try { return await Promise.race([operation, stopped.promise]) }
          finally { callSignal.removeEventListener('abort', abort) }
        },
        close,
      }
    } catch (error) {
      connection.close()
      endpoint.socket.destroy()
      throw error
    }
  },
}
