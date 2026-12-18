/** One design-bound MCP session per engineering conversation: opened on demand, re-verified per call, closed with its Agent. */
import { compatibleCapability } from './business-capabilities.js'

const ATTEMPT_TIMEOUT_MS = 60_000
const RETRY_DELAY_MS = 5_000
const reasons = new Set(['unbound', 'ambiguous', 'disconnected', 'mismatch', 'unsupported', 'aborted'])

const reasonOf = error => reasons.has(error?.message) ? error.message : 'disconnected'
// The editor may serialize coordinates or angles as -0; JSON cannot round-trip it, and Host tool outputs require lossless JSON.
const withoutNegativeZero = value => typeof value === 'number' ? (Object.is(value, -0) ? 0 : value)
  : Array.isArray(value) ? value.map(withoutNegativeZero)
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withoutNegativeZero(item)]))
      : value

/**
 * Track one adapter-backed MCP session per engineering conversation.
 * @param adapters - registry resolving the product adapter for a Session id.
 * @param allowWrites - include all supported query candidates alongside declared capabilities.
 * @param supportsTool - exclude operations the host cannot scope to this design.
 * @param fileOperationScope - classify file arguments again immediately before dispatch.
 * @param tools - additional raw tool names to expose; package-declared capabilities are always included, and omission also uses the adapter's curated read-only defaults.
 * @param capabilities - editor tools assigned to atomic business skills.
 * @param directWrites - identifies managed project children whose package-declared writes need no controller approval.
 * @param autonomousAccess - checks the current owner's permission for this project session at discovery and dispatch.
 * @param reserveWrite - admits one editor mutation and returns a check for the final socket dispatch.
 * @param designIdOf - map an authorized execution session to the stable physical design identity.
 * @param timeoutMs - budget for one discover, connect, verify, and list attempt.
 * @param retryDelayMs - quiet period before a failed binding retries.
 * @param now - clock used for the retry delay.
 * @returns idempotent `ensure`, `dispose`, and detached `describe` operations.
 */
export function createBindings({ adapters, allowWrites = false, tools, capabilities = new Map(), authorize, directWrites = () => false, autonomousAccess = () => false,
  supportsTool = () => true, fileOperationScope = () => undefined, onSessionClosed, ownsSession = (agent, id) => agent?.session?.id === id,
  reserveWrite, designIdOf = id => id,
  timeoutMs = ATTEMPT_TIMEOUT_MS, retryDelayMs = RETRY_DELAY_MS, now = () => Date.now() }) {
  const entries = new Map()
  const exposureFor = adapter => {
    const declared = tool => capabilities.has(tool.rawName)
    if (allowWrites) return () => true
    if (tools !== undefined) return tool => declared(tool) || tools.includes(tool.rawName)
    // Without an explicit policy, only the product's curated read-only tools reach the model.
    // Curation is authoritative: several RedPCB read-only tools carry no annotation at all.
    const defaults = adapter.defaultTools ?? []
    return tool => defaults.includes(tool.rawName) || declared(tool)
  }

  function ensure(sessionId, signal) {
    let entry = entries.get(sessionId)
    if (entry === undefined) {
      entry = { sessionId, status: 'idle', reason: undefined, designPath: undefined, tools: [], definitions: [], session: undefined, retryAt: 0, disposing: false }
      entries.set(sessionId, entry)
    }
    if (entry.status === 'ready') {
      refreshAccess(entry)
      return entry
    }
    if (entry.status === 'connecting' || entry.disposing || now() < entry.retryAt) return entry
    entry.status = 'connecting'
    entry.reason = undefined
    const attempt = signal ?? AbortSignal.timeout(timeoutMs)
    void open(entry, attempt).catch(() => {})
    return entry
  }

  async function open(entry, signal) {
    const adapter = adapters.match(entry.sessionId)
    if (adapter === undefined) return settle(entry, 'unbound')
    let endpoint
    try {
      endpoint = await adapter.discover(designIdOf(entry.sessionId), signal)
      entry.designPath = endpoint.designPath
      entry.editor = { pid: endpoint.pid, generation: endpoint.generation, port: endpoint.port }
      const session = await adapter.open(endpoint, signal)
      if (entry.disposing) {
        session.close()
        return
      }
      entry.session = session
      entry.tools = session.tools
      refresh(entry, adapter, autonomousAccess(entry.sessionId))
      entry.status = 'ready'
      entry.reason = undefined
    } catch (error) {
      endpoint?.socket?.destroy()
      settle(entry, reasonOf(error))
    }
  }

  function settle(entry, reason) {
    entry.status = 'unavailable'
    entry.reason = reason
    entry.retryAt = now() + retryDelayMs
    entry.tools = []
    entry.definitions = []
  }

  function refreshAccess(entry) {
    const autonomous = autonomousAccess(entry.sessionId)
    if (entry.autonomous !== autonomous) refresh(entry, adapters.match(entry.sessionId), autonomous)
  }

  function refresh(entry, adapter, autonomous) {
    const exposed = exposureFor(adapter)
    entry.definitions = entry.tools.filter(tool => {
      const cap = capabilities.get(tool.rawName)
      const external = adapter.externalQueries?.includes(tool.rawName)
      const query = (adapter.approvalFreeTools ?? adapter.defaultTools)?.includes(tool.rawName)
      if (!supportsTool(tool.rawName, autonomous)) return false
      if (!exposed(tool) || !cap && !query && !external) return false
      return compatibleCapability(external ? { arguments: 'empty-object' } : cap, tool)
    }).map(tool => definition(entry, adapter, tool, autonomous))
    entry.autonomous = autonomous
  }

  function definition(entry, adapter, tool, autonomous) {
    const capability = capabilities.get(tool.rawName)
    const external = adapter.externalQueries?.includes(tool.rawName) === true
    const empty = external || capability?.arguments === 'empty-object'
    const mayWrite = capability ? capability.approval !== 'free' : autonomous && !tool.readOnly && !external
    const query = !capability && (adapter.approvalFreeTools?.includes(tool.rawName) || external || tool.readOnly === true)
    const generation = entry.session
    return {
      name: `mcp__${adapter.kind}__${tool.rawName}`,
      rawName: tool.rawName, query,
      description: tool.description || `${adapter.label} tool ${tool.rawName}.`,
      parameters: empty ? { type: 'object', properties: {}, additionalProperties: false } : tool.inputSchema,
      output: { schema: { type: 'object' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
      presentCall: args => ({ card: 'generic', title: `${adapter.label} ${tool.rawName}`, rawInput: args }),
      async execute(args, exec) {
        const current = () => entries.get(entry.sessionId) === entry && entry.session === generation && entry.status === 'ready'
          && entry.tools.includes(tool) && ownsSession(exec.agent, entry.sessionId) && autonomousAccess(entry.sessionId) === autonomous
        if (!current()) return { status: 'unavailable', reason: 'binding_changed' }
        if (!args || typeof args !== 'object' || Array.isArray(args)) return { status: 'unavailable', reason: 'invalid_arguments' }
        if (empty && Object.keys(args).length > 0) return { status: 'unavailable', reason: 'in_place_only' }
        const approvedArgs = structuredClone(args)
        const classify = () => fileOperationScope(tool.rawName, approvedArgs, entry.designPath, autonomous, entry.sessionId)
        const file = await classify()
        if (file?.kind === 'blocked') return { status: 'unavailable', reason: 'unsupported_file_operation' }
        const needsAccess = !autonomous && (external || file?.kind === 'outside')
        let authorized = true
        if (needsAccess || capability && capability.approval !== 'free' && !directWrites(exec.agent)) {
          const reason = `工程：${entry.designPath}\n操作：${tool.rawName}\n本次参数：${JSON.stringify(approvedArgs)}\n仅批准本次调用。`
          authorized = await authorize?.(exec, `mcp__${adapter.kind}__${tool.rawName}`, reason, {
            generation, designPath: entry.designPath, args: approvedArgs, external: needsAccess, fileScope: file?.scope, fileLabel: file?.label,
          })
          if (!authorized) return { status: 'unavailable', reason: 'not_approved' }
        }
        let writeLive
        const preflight = async () => {
          const target = file && await classify()
          return target?.kind === file?.kind && target?.scope === file?.scope && current() && !exec.signal?.aborted
            && (!writeLive || writeLive())
            && (typeof authorized !== 'function' || authorized())
        }
        if (!await preflight()) return { status: 'unavailable', reason: 'binding_changed' }
        if (!query && reserveWrite) {
          writeLive = await reserveWrite(exec, approvedArgs)
          if (!writeLive) return { status: 'unavailable', reason: 'pending_capability', nextStep: '先只读复核原操作，不要重新提交或继续编辑。' }
          if (!await preflight()) return { status: 'unavailable', reason: 'binding_changed' }
        }
        const result = await call(entry, tool.rawName, approvedArgs, exec.signal, preflight)
        if (result.status === 'ok' && capability?.verification === 'editor-reply-only') return { ...result,
          verification: { designPath: entry.designPath, evidence: 'editor_reply', independentDiskCheck: false }, guidance: capability.report }
        return mayWrite && (result.status === 'unavailable' || result.status === 'cancelled') ? { ...result, outcome: 'unknown', nextStep: '先核验设计，不要自动重发写请求。' } : result
      },
    }
  }

  async function call(entry, rawName, args, signal, preflight) {
    if (entry.status !== 'ready' || entry.session === undefined) {
      return { status: 'unavailable', reason: entry.reason ?? 'unbound' }
    }
    const session = entry.session
    try {
      const result = await session.call(rawName, args, signal, preflight)
      return {
        status: result?.isError === true ? 'error' : 'ok',
        content: withoutNegativeZero(result?.content ?? []),
        ...(result?.structuredContent === undefined ? {} : { structuredContent: withoutNegativeZero(result.structuredContent) }),
      }
    } catch (error) {
      // A cancelled turn is not a lost connection: keep the binding for the next step.
      if (signal?.aborted === true) return { status: 'cancelled' }
      if (entry.session !== session) return { status: 'unavailable', reason: 'binding_changed' }
      onSessionClosed?.(session)
      session.close()
      entry.session = undefined
      settle(entry, reasonOf(error))
      return { status: 'unavailable', reason: entry.reason }
    }
  }

  /** Close one conversation's connection; a later ensure() opens a fresh one. */
  function dispose(sessionId) {
    const entry = entries.get(sessionId)
    if (entry === undefined) return
    entry.disposing = true
    if (entry.session) onSessionClosed?.(entry.session)
    entry.session?.close()
    entry.session = undefined
    entries.delete(sessionId)
  }

  /** Detached state for prompt text and diagnostics; undefined means no binding was ever requested. */
  function describe(sessionId) {
    const entry = entries.get(sessionId)
    if (entry === undefined) return undefined
    if (entry.status === 'ready') refreshAccess(entry)
    return {
      status: entry.status,
      autonomous: entry.autonomous === true,
      reason: entry.reason,
      designPath: entry.designPath,
      tools: entry.definitions.map(tool => tool.name),
      totalTools: entry.tools.length,
      capabilities: [...capabilities.values()].filter(spec => spec.label).map(spec => {
        const offered = entry.tools.find(tool => tool.rawName === spec.tool)
        const enabled = entry.definitions.some(tool => tool.name === `mcp__${adapters.match(sessionId)?.kind}__${spec.tool}`)
        const availability = entry.status !== 'ready' ? 'binding_not_ready' : !offered ? 'not_offered' : !compatibleCapability(spec, offered) ? 'incompatible_schema' : enabled ? 'available' : 'excluded_by_policy'
        return { label: spec.label, tool: spec.tool, availability, report: spec.report }
      }),
    }
  }

  return { ensure, dispose, describe, currentSession: id => entries.get(id)?.status === 'ready' ? entries.get(id).session : undefined }
}

/**
 * Wait until the host has verified this conversation's editor, so a dispatched action reaches the
 * engineer only after its design tools exist. The editor can need tens of seconds after launch to
 * answer MCP; delivering earlier makes the engineer's first step report an unbound design.
 * @param bindings - registry created by {@link createBindings}.
 * @param sessionId - bound design conversation id.
 * @param signal - caller cancellation; aborting rejects without waiting out the timeout.
 * @param timeoutMs - upper bound on the wait.
 * @param pollMs - interval between readiness checks.
 * @returns true once verified, false when the timeout elapses first.
 */
export async function waitForBinding(bindings, sessionId, signal, timeoutMs = 90_000, pollMs = 1_000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    signal?.throwIfAborted()
    bindings.ensure(sessionId, signal)
    if (bindings.describe(sessionId)?.status === 'ready') return true
    if (Date.now() >= deadline) return false
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, pollMs)
      signal?.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason) }, { once: true })
    })
  }
}
