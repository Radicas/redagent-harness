/** One design-bound MCP session per engineering conversation: opened on demand, re-verified per call, closed with its Agent. */
import { actionAllowsCapability } from './business-actions.js'
import { compatibleCapability } from './business-capabilities.js'

const ATTEMPT_TIMEOUT_MS = 60_000
const RETRY_DELAY_MS = 5_000
const reasons = new Set(['unbound', 'ambiguous', 'disconnected', 'mismatch', 'unsupported', 'aborted'])

const reasonOf = error => reasons.has(error?.message) ? error.message : 'disconnected'

/**
 * Track one adapter-backed MCP session per engineering conversation.
 * @param adapters - registry resolving the product adapter for a Session id.
 * @param allowWrites - consider every discovered tool; action, host support and authorization checks still apply.
 * @param tools - exact raw tool names to expose; omission uses the adapter's curated read-only defaults.
 * @param capabilities - editor tools assigned to atomic business skills.
 * @param actions - enabled business actions with resolved atomic skill dependencies.
 * @param timeoutMs - budget for one discover, connect, verify, and list attempt.
 * @param retryDelayMs - quiet period before a failed binding retries.
 * @param now - clock used for the retry delay.
 * @returns idempotent `ensure`, `dispose`, and detached `describe` operations.
 */
export function createBindings({ adapters, allowWrites = false, tools, capabilities = new Map(), actions = new Map(), authorize, supportsTool = () => true, fileOperationScope = () => undefined, onSessionClosed, actionScope = () => undefined, ownsSession = (agent, id) => agent?.session?.id === id, timeoutMs = ATTEMPT_TIMEOUT_MS, retryDelayMs = RETRY_DELAY_MS, now = () => Date.now() }) {
  const entries = new Map()
  const exposureFor = adapter => {
    if (allowWrites) return () => true
    if (tools !== undefined) return tool => tools.includes(tool.rawName)
    // Without an explicit policy, only the product's curated read-only tools reach the model.
    // Curation is authoritative: several RedPCB read-only tools carry no annotation at all.
    const defaults = adapter.defaultTools ?? []
    return tool => defaults.includes(tool.rawName) || capabilities.has(tool.rawName)
  }

  function ensure(sessionId, signal) {
    let entry = entries.get(sessionId)
    if (entry === undefined) {
      entry = { sessionId, status: 'idle', reason: undefined, designPath: undefined, tools: [], definitions: [], session: undefined, retryAt: 0, disposing: false }
      entries.set(sessionId, entry)
    }
    if (entry.status === 'ready' && entry.scope !== actionScope(sessionId)) refresh(entry, adapters.match(sessionId))
    if (entry.status === 'ready' || entry.status === 'connecting' || entry.disposing || now() < entry.retryAt) return entry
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
      endpoint = await adapter.discover(entry.sessionId, signal)
      entry.designPath = endpoint.designPath
      const session = await adapter.open(endpoint, signal)
      if (entry.disposing) {
        session.close()
        return
      }
      entry.session = session
      entry.tools = session.tools
      refresh(entry, adapter)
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

  function refresh(entry, adapter) {
    const scope = actionScope(entry.sessionId)
    const action = actions.get(scope?.action)
    entry.scope = scope
    entry.definitions = entry.tools.filter(exposureFor(adapter)).filter(tool => {
      if (!supportsTool(tool.rawName)) return false
      const cap = capabilities.get(tool.rawName)
      if (cap && !actionAllowsCapability(action, cap)) return false
      const query = (adapter.approvalFreeTools ?? adapter.defaultTools)?.includes(tool.rawName)
      const external = adapter.externalQueries?.includes(tool.rawName) && action !== undefined
      if (!cap && !query && !external) return false
      return compatibleCapability(external ? {arguments:'empty-object'} : cap, tool)
    }).map(tool => definition(entry, adapter, tool, scope))
  }

  function definition(entry, adapter, tool, scope) {
    const capability = capabilities.get(tool.rawName)
    const external = adapter.externalQueries?.includes(tool.rawName) === true
    const empty = external || capability?.arguments === 'empty-object'
    const generation = entry.session
    return {
      name: `mcp__${adapter.kind}__${tool.rawName}`,
      description: tool.description || `${adapter.label} tool ${tool.rawName}.`,
      parameters: empty ? { type: 'object', properties: {}, additionalProperties: false } : tool.inputSchema,
      output: { schema: { type: 'object' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
      presentCall: args => ({ card: 'generic', title: `${adapter.label} ${tool.rawName}`, rawInput: args }),
      async execute(args, exec) {
        const current = () => entries.get(entry.sessionId) === entry && entry.session === generation && entry.status === 'ready' && entry.tools.includes(tool) && ownsSession(exec.agent, entry.sessionId)
        if (!current()) return { status: 'unavailable', reason: 'binding_changed' }
        if (scope !== actionScope(entry.sessionId) || scope?.signal.aborted) return { status: 'unavailable', reason: 'action_changed' }
        if (!args || typeof args !== 'object' || Array.isArray(args)) return { status: 'unavailable', reason: 'invalid_arguments' }
        if (empty && Object.keys(args).length > 0) return { status: 'unavailable', reason: 'in_place_only' }
        const approvedArgs = structuredClone(args)
        const classify = () => fileOperationScope(tool.rawName, approvedArgs, entry.designPath)
        const file = await classify()
        if (file?.kind === 'blocked') return { status: 'unavailable', reason: 'unsupported_file_operation' }
        const operation = scope?.signal ? { ...exec, signal: AbortSignal.any([exec.signal, scope.signal]) } : exec
        const details = { generation, scope, designPath: entry.designPath, args: approvedArgs, external: external || file?.kind === 'outside', fileScope:file?.scope, fileLabel:file?.label }
        const authorized = await authorize?.(operation, `mcp__${adapter.kind}__${tool.rawName}`, details)
        if (!authorized) return { status: 'unavailable', reason: 'not_approved' }
        if (file) {
          const checked = await classify()
          if (checked?.kind !== file.kind || checked?.scope !== file.scope) return { status:'unavailable', reason:'file_scope_changed' }
        }
        if (!current() || exec.signal?.aborted || typeof authorized === 'function' && !authorized()) return { status: 'unavailable', reason: 'binding_changed' }
        if (scope !== actionScope(entry.sessionId) || operation.signal.aborted) return { status: 'unavailable', reason: 'action_changed' }
        const preflight = async () => {
          const target = file && await classify()
          return target?.kind === file?.kind && target?.scope === file?.scope && current() && scope === actionScope(entry.sessionId) && !operation.signal.aborted && (typeof authorized !== 'function' || authorized())
        }
        const result = await call(entry, tool.rawName, approvedArgs, operation.signal, preflight)
        if (result.status === 'ok' && capability?.verification === 'editor-reply-only') return { ...result,
          verification: { designPath: entry.designPath, evidence: 'editor_reply', independentDiskCheck: false }, guidance: capability.report }
        return capability && capability.approval !== 'free' && (result.status === 'unavailable' || result.status === 'cancelled') ? { ...result, outcome: 'unknown', nextStep: '先核验设计，不要自动重发写请求。' } : result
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
        content: result?.content ?? [],
        ...(result?.structuredContent === undefined ? {} : { structuredContent: result.structuredContent }),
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
    const scope = actionScope(sessionId)
    const action = actions.get(scope?.action)
    return {
      status: entry.status,
      reason: entry.reason,
      designPath: entry.designPath,
      tools: entry.definitions.map(tool => tool.name),
      totalTools: entry.tools.length,
      ...(scope !== undefined ? { activeAction: scope?.action ?? null } : {}),
      capabilities: [...capabilities.values()].filter(spec => spec.label && (scope === undefined || actionAllowsCapability(action, spec))).map(spec => {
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
