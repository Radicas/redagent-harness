/** Run trusted queries and checkpoint each editor write through the current Agent's native tool registry. */
import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'

const text = z.string().min(1)
const editor = z.strictObject({ pid: z.int().positive(), generation: text, port: z.int().positive() })
const intentKey = (design, runId) => createHash('sha256').update(JSON.stringify([design, runId])).digest('hex')
const link = z.strictObject({ intent: text, step: z.int().positive(), ordinal: z.int().positive() })
const state = z.strictObject({
  runner: link.optional(),
  project: text, controller: text, design: text, editor, assignment: text, call: text,
  skill: text, version: z.int().positive(), input: z.json(), checkpoint: z.json(), receipt: z.json().optional(),
  phase: z.enum(['pending', 'unknown', 'unverified', 'verified', 'mocked', 'failed']),
  reason: text.optional(), evidence: z.json().optional(),
  trace: z.array(z.strictObject({ tool: text, outcome: text })),
})
const pending = row => row !== undefined && !['verified', 'mocked', 'failed'].includes(row.phase)
const blocked = reason => ({ status: 'blocked', reason })
const unknown = reason => ({ status: 'unknown', reason })
const key = path => path.replaceAll('\\', '/').toLowerCase()
const stopped = '停止编辑。只能用原参数复核原操作；无法确认时请用户在编辑器中核对，不要重新提交。'

/**
 * Match each skill with a query or one declared write operation and its configuration tools.
 * @param actions - enabled skill and workflow catalog.
 * @param capabilities - editor operations keyed by raw name.
 * @param providers - implementations supplied by the host.
 * @returns methods keyed by skill id.
 */
export function resolveMethods(actions, capabilities, providers) {
  const methods = new Map()
  for (const action of actions.values()) {
    if (action.methodVersion === undefined) continue
    const matches = providers.filter(method => method.id === action.id && method.version === action.methodVersion)
    const [method] = matches
    const write = method && capabilities.get(method.tools[method.write])
    const compatible = method?.query !== undefined
      ? method.write === undefined && typeof method.query === 'function' && Object.keys(method.tools).length > 0
        && Object.values(method.tools).every(name => !capabilities.has(name))
      : write?.skills.includes(action.id) && write.approval !== 'free'
        && (method.setup ?? []).every(step => {
          const config = capabilities.get(method.tools[step])
          return config?.approval === 'free' && config.skills.includes(action.id)
        })
    if (matches.length !== 1 || !compatible) {
      throw new Error(`Missing or incompatible RedEDA method: ${action.id} v${action.methodVersion}`)
    }
    methods.set(action.id, method)
  }
  return methods
}

function accepts(definition, args) {
  try {
    const schema = definition.parameters
    return schema?.type === 'object' && Object.keys(args).every(field => Object.hasOwn(schema.properties ?? {}, field))
      && z.fromJSONSchema(schema).safeParse(args).success
  } catch (_unsupportedSchema) {
    return false
  }
}

function boundDefinition(ctx, exec, entry, rawName) {
  const definition = entry.definitions.find(def => def.rawName === rawName)
  if (definition && ctx.tools.get(definition.name, exec.agent) === definition
    && (!exec.toolStep || exec.toolStep.declares(definition))) return definition
}

function plan(ctx, exec, entry, method, input, resume) {
  const args = method.calls(input)
  const steps = new Map()
  for (const [step, rawName] of Object.entries(method.tools)) {
    if (resume && !method.verificationTools.includes(step)) continue
    const definition = boundDefinition(ctx, exec, entry, rawName)
    if (!definition && method.query && method.optionalReads?.includes(step)) continue
    const query = step !== method.write && !method.setup?.includes(step)
    if (!definition || definition.query !== query || resume && !query) return blocked('required_tool_unavailable')
    // A write that needs a live editor handle supplies its arguments after the reads.
    if ((step !== method.write || args[step] !== undefined) && !accepts(definition, args[step])) return blocked('incompatible_schema')
    steps.set(step, { definition, args: args[step] })
  }
  return { steps }
}

/**
 * Open the last write checkpoint per project. Unresolved rows survive agent or host restarts.
 * @param ctx - host tool pipeline and durable storage.
 * @param options - project access, current editor bindings, trusted methods and timing policy.
 * @returns execution, write admission, supervision and shutdown operations.
 */
export async function openCapabilityRuntime(ctx, { projectState, bindings, methods, allowed, timeoutMs, pollMs, checkPrepared }) {
  const domain = await ctx.storageDomain.open({
    name: 'rededa_capability_runs', version: 1, tables: { latest: { valueSchema: state } },
  })
  const latest = domain.table('latest')
  let journal
  const openJournal = () => journal ??= ctx.storageDomain.open({
    name: 'rededa_runner_intents', version: 1, tables: { runs: { valueSchema: z.strictObject({
      digest: text, phase: z.enum(['started', 'finished']), completed: z.int().nonnegative(),
      status: text.optional(), writes: z.array(state).optional(),
    }) } },
  })

  const segments = new Map()
  // Keep earlier writes after latest advances. The native checkpoint is authoritative
  // if the process exits before its matching journal entry is refreshed.
  async function inspectWrites(childId, runId) {
    const design = designIdOf(childId)
    const intent = intentKey(design, runId)
    const runs = (await openJournal()).table('runs')
    const rows = [...(runs.get(intent)?.writes ?? [])]
    const current = latest.get(design)
    if (current?.runner?.intent === intent && current.project === design) {
      const index = rows.findIndex(row => row.call === current.call && row.runner.ordinal === current.runner.ordinal)
      if (index < 0) rows.push(current)
      else rows[index] = current
    }
    return rows.map(row => ({ step: row.runner.step, ordinal: row.runner.ordinal, call: row.call,
      skill: row.skill, version: row.version, phase: row.phase === 'pending' ? 'unknown' : row.phase }))
  }
  // Controller-specific children share one durable checkpoint and one in-flight operation per design.
  const designIdOf = childId => projectState.designIdOf?.(childId) ?? childId
  const active = new Map()
  // A write by any controller invalidates other children's captures of this design.
  const revisions = new Map()
  const closing = new AbortController()
  const available = agent => !closing.signal.aborted && allowed(agent)
    && projectState.mode(agent.session.header.parentSession) === 'autonomous'

  function readyBinding(id, project) {
    if (project?.instance.phase !== 'ready' || project.taskPhase === 'closed') return
    const entry = bindings.ensure(id)
    if (bindings.currentSession(id) && entry.autonomous && editor.safeParse(entry.editor).success
      && key(entry.designPath) === key(project.designPath)) return entry
  }

  function designLocked(id) {
    return closing.signal.aborted || segments.has(id) || active.has(id) || pending(latest.get(id))
  }

  // Inspect a captured session only. A disconnected editor must not be reopened for a preview.
  function captureAdmission(exec, owner) {
    const id = exec.agent.id
    const session = bindings.currentSession(id)
    const identity = () => {
      const project = projectState.project(id)
      return [designIdOf(id), project?.controllerSessionId, project?.designPath, project?.assignment]
    }
    const expected = structuredClone(identity())
    return steps => isDeepStrictEqual(identity(), expected) ? checkSteps(steps, exec, session, owner) : 'project_changed'
  }

  function checkSteps(steps, exec, session, owner) {
    const { agent } = exec
    if (!available(agent)) return 'autonomous_project_required'
    const design = designIdOf(agent.id)
    if (segments.get(design) !== owner || active.has(design) || pending(latest.get(design))) return 'design_locked'
    const project = projectState.project(agent.id)
    if (!session || bindings.currentSession(agent.id) !== session) return 'binding_changed'
    const entry = readyBinding(agent.id, project)
    if (!entry || bindings.currentSession(agent.id) !== session) return 'binding_not_ready'
    for (const step of steps) {
      const method = methods.get(step.skill)
      if (!method || method.version !== step.version) return 'method_mismatch'
      if (method.enabled && !method.enabled(project.assignment)) return 'scenario_not_enabled'
      const planned = plan(ctx, exec, entry, method, step.input, false)
      if (!planned.steps) return planned.reason
    }
  }

  // Reserve synchronously before any storage await. An interrupted intent is never retried.
  async function withSegment(exec, runId, plan, execute, recovery) {
    if (plan.status !== 'validated' || !text.safeParse(runId).success) return blocked('invalid_input')
    const child = exec.agent.id
    const design = designIdOf(child)
    const owner = { child, done: Promise.withResolvers() }
    const admission = captureAdmission(exec, owner)
    if (designLocked(design)) return blocked('design_locked')
    segments.set(design, owner)
    try {
      const reason = admission(plan.steps)
      if (reason) return blocked(reason)
      const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
      const key = intentKey(design, runId)
      const project = projectState.project(child)
      const digest = hash([child, project.controllerSessionId, project.designPath, project.assignment, plan.steps])
      const runs = (await openJournal()).table('runs')
      const existing = runs.get(key)
      if (existing && (!recovery || existing.digest !== digest || existing.phase === 'finished')) return { ...blocked(existing.digest !== digest ? 'intent_conflict'
        : existing.phase === 'finished' ? 'already_processed' : 'recovery_required'), completed: existing.completed }
      let restored
      if (recovery) {
        const row = latest.get(design)
        const entry = readyBinding(child, projectState.project(child))
        if (!existing || !entry || admission(plan.steps) || existing.writes?.length !== 1
          || ![1, 2].includes(existing.completed) || row?.phase !== 'verified' || row.runner?.intent !== key
          || row.runner.step !== 2 || row.runner.ordinal !== 1 || !isDeepStrictEqual(existing.writes[0], row)
          || row.project !== design || row.controller !== project.controllerSessionId || row.design !== entry.designPath.replaceAll('\\', '/').toLowerCase()
          || !isDeepStrictEqual(row.editor, entry.editor) || row.assignment !== hash(project.assignment)
          || row.skill !== plan.steps[1]?.skill || row.version !== plan.steps[1].version
          || !isDeepStrictEqual(row.input, plan.steps[1].input)) return blocked('recovery_mismatch')
        const method = methods.get(row.skill)
        if (!method.receiptSchema.safeParse(row.receipt).success || !method.checkpoint.safeParse(row.checkpoint).success) return blocked('recovery_mismatch')
        restored = recovery(row, plan.steps)
        if (!restored) return blocked('recovery_mismatch')
      }
      const record = existing ? { ...existing, completed: 2 } : { digest, phase: 'started', completed: 0, writes: [] }
      owner.intent = key
      owner.archive = async row => {
        const index = record.writes.findIndex(item => item.call === row.call && item.runner.ordinal === row.runner.ordinal)
        record.writes = [...record.writes]
        if (index < 0) record.writes.push(row)
        else record.writes[index] = row
        await runs.put(key, { ...record })
      }
      await runs.put(key, { ...record })
      let next = 0
      const dispatch = async (step, index, send) => {
        if (segments.get(design) !== owner || owner.ticket || index !== next || step !== plan.steps[index]
          || (restored && index === 1)) return blocked('invalid_sequence')
        const issue = admission(plan.steps.slice(index))
        if (issue) return blocked(issue)
        const callId = randomUUID()
        owner.ticket = { callId, step, number: index + 1 }
        next++
        try {
          const result = await send(callId)
          if (result.status === 'verified' && restored && index === 0) {
            if (!restored.matches(result)) return blocked('recovery_state_changed')
            next = 2
          } else if (result.status === 'verified') {
            record.completed++
            await runs.put(key, { ...record })
          }
          return result
        } finally { owner.ticket = undefined }
      }
      const report = await execute({ admission, dispatch, restored })
      await runs.put(key, { ...record, phase: 'finished', status: report.status })
      return report
    } finally {
      segments.delete(design)
      owner.done.resolve()
    }
  }

  // Only the exact nested dispatch can consume the write permit. A wrapper retry cannot consume it twice.
  async function reserveWrite(exec, args) {
    const id = designIdOf(exec.agent.id)
    const run = active.get(id)
    if (!run) {
      if (designLocked(id)) return
      return () => {
        if (designIdOf(exec.agent.id) !== id || designLocked(id)) return false
        revisions.delete(id)
        return true
      }
    }
    if (run.childId !== exec.agent.id) return
    const permit = run.permit
    if (!permit || permit.id !== exec.callId || permit.definition !== exec.definition || !isDeepStrictEqual(permit.args, args)
      || !run.live() || permit.prior !== run.record) return
    run.permit = undefined
    revisions.delete(id)
    // Configuration changes command options only. It must never replace a pending design receipt.
    if (!permit.row) return run.live
    try {
      if (run.owner) {
        permit.row.runner = { intent: run.owner.intent, step: run.owner.ticket.number, ordinal: ++run.ordinal }
      }
      await latest.put(id, permit.row)
      run.record = permit.row
      if (run.owner) await run.owner.archive(permit.row)
    } catch (error) {
      run.failure = 'checkpoint_unavailable'
      throw error
    }
    return run.live
  }

  function status(childId) {
    const id = designIdOf(childId)
    const row = latest.get(id)
    if (active.has(id) || segments.has(id)) return { phase: 'running' }
    if (!row) return
    return { phase: row.phase === 'pending' ? 'unknown' : row.phase,
      ...(row.reason ? { failureCode: row.reason } : {}) }
  }

  async function execute(method, input, exec, run) {
    const { agent } = exec
    const id = agent.id
    const project = projectState.project(id)
    const entry = readyBinding(id, project)
    if (!entry) return blocked('binding_not_ready')
    const session = bindings.currentSession(id)
    const signal = AbortSignal.any([exec.signal, closing.signal, AbortSignal.timeout(timeoutMs)])
    const previous = latest.get(run.designId)
    const resume = pending(previous)
    if (method.enabled && !method.enabled(project.assignment)) {
      return resume ? unknown('scenario_not_enabled') : blocked('scenario_not_enabled')
    }
    if (resume) {
      if (previous.project !== run.designId || previous.controller !== project.controllerSessionId || previous.design !== key(entry.designPath)
        || !isDeepStrictEqual(previous.editor, entry.editor)) return unknown('editor_changed')
      if (method.query !== undefined || previous.skill !== method.id || previous.version !== method.version || !isDeepStrictEqual(previous.input, input)) {
        return unknown('different_operation_pending')
      }
      if (!method.receiptSchema.safeParse(previous.receipt).success || !method.checkpoint.safeParse(previous.checkpoint).success) {
        return unknown('missing_receipt_or_checkpoint')
      }
      run.record = previous
    }
    const assignment = JSON.stringify(project.assignment)
    run.live = () => !signal.aborted && active.get(run.designId) === run && available(agent) && designIdOf(id) === run.designId
      && bindings.currentSession(id) === session
      && JSON.stringify(projectState.project(id).assignment) === assignment
    if (method.query && method.localPreflight) {
      const local = await method.localPreflight(project.assignment)
      if (!run.live()) return { status: 'failed', reason: 'binding_or_deadline_changed' }
      if (local) return local
    }
    const planned = plan(ctx, exec, entry, method, input, resume)
    if (!planned.steps) return resume ? unknown(planned.reason) : planned
    const trace = run.trace
    async function invoke(step, row, update) {
      const { definition, args: initial } = planned.steps.get(step)
      let args = initial
      if (update !== undefined) {
        const patch = typeof update === 'number' ? { offset: update } : update
        const [field] = Object.keys(patch)
        const value = patch[field]
        const valid = (field === 'offset' && initial.offset === 0 && Number.isSafeInteger(value) && value >= 0)
          || (field === 'cursor' && initial.cursor === null && (value === null || typeof value === 'string'))
          || (field === 'token' && definition.rawName === 'ecad_objects_children_v1' && typeof value === 'string')
        args = { ...initial, [field]: value }
        if (!method.query || !definition.query || !valid || Object.keys(patch).length !== 1 || !accepts(definition, args)) {
          run.failure = 'incompatible_schema'
          throw new Error('Invalid RedEDA query arguments')
        }
      }
      if (!run.live() || ctx.tools.get(definition.name, agent) !== definition) {
        run.failure = 'binding_changed'
        throw new Error('RedEDA binding changed')
      }
      const call = { id: randomUUID(), type: 'tool-call', name: definition.name, arguments: JSON.stringify(args) }
      const attempt = { tool: definition.rawName, outcome: 'pending' }
      trace.push(attempt)
      if (!definition.query) {
        run.permit = { id: call.id, definition, args, prior: run.record,
          row: row && { ...row, trace: structuredClone(trace) } }
      }
      const batch = await ctx.tools.execute({ calls: [call], agent, signal, toolStep: exec.toolStep })
      for (const context of batch.additionalContexts) exec.deferContext(context)
      if (batch.concluded) exec.concludeTurn()
      const { result } = batch.results[0]
      attempt.outcome = result.isError ? 'denied_or_failed' : result.value.status
      if (result.isError) {
        const detail = String(result.error?.message ?? result.content?.[0]?.text ?? '').slice(0, 200)
        if (detail && run.failureDetail === undefined) run.failureDetail = detail
      }
      // Only the read-only provider can recognize a specific editor error as a preflight result.
      if (!batch.concluded && !result.isError && result.value.status === 'error' && run.live()
        && method.query && method.acceptsQueryError?.(step, result.value.structuredContent)) return result.value.structuredContent
      if (batch.concluded || result.isError || result.value.status !== 'ok' || !run.live()) {
        const reason = signal.aborted ? 'cancelled_or_timed_out' : result.isError ? 'tool_denied_or_failed'
          : result.value.reason ?? (method.query !== undefined && result.value.status === 'error' ? 'query_failed' : 'tool_unavailable')
        run.failure ??= reason
        const error = new Error('RedEDA nested tool did not complete')
        error.capabilityReason = reason
        throw error
      }
      return result.value.structuredContent
    }
    const read = (step, update) => {
      if (!planned.steps.get(step)?.definition.query) throw new Error('RedEDA method attempted an unplanned write')
      return invoke(step, undefined, update)
    }
    if (method.query !== undefined) {
      if (!revisions.has(run.designId)) revisions.set(run.designId, {})
      const result = await method.query(input, read, {
        designPath: entry.designPath,
        session, assignment, revision: revisions.get(run.designId), live: run.live, timeoutMs,
        hasTool(rawName, args) {
          const definition = boundDefinition(ctx, exec, entry, rawName)
          return !!definition && (args === undefined || accepts(definition, args))
        },
      })
      return run.live() ? result : { status: 'failed', reason: 'binding_or_deadline_changed' }
    }
    if (!resume) {
      const prepared = await method.prepare(input, read, { assignment: project.assignment, previous })
      if (prepared.status !== 'ready') return prepared
      const mismatch = checkPrepared?.(exec, prepared.checkpoint)
      if (mismatch) return blocked(mismatch)
      const write = planned.steps.get(method.write)
      if (write.args === undefined) {
        if (!accepts(write.definition, prepared.writeArgs)) return blocked('incompatible_schema')
        write.args = prepared.writeArgs
      }
      const row = {
        project: run.designId, controller: project.controllerSessionId, design: key(entry.designPath), editor: entry.editor,
        assignment: createHash('sha256').update(assignment).digest('hex'), call: exec.callId, skill: method.id, version: method.version, input,
        checkpoint: method.checkpoint.parse(prepared.checkpoint), phase: 'pending',
      }
      const configure = step => {
        if (!method.setup?.includes(step)) throw new Error('Undeclared RedEDA configuration')
        return invoke(step)
      }
      for (const stage of prepared.stages ?? [undefined]) {
        const problem = await method.configure?.(stage, configure, row.checkpoint, run.record?.receipt)
        if (problem) return run.record ? unknown(problem) : blocked(problem)
        const prior = run.record
        const data = await invoke(method.write, prior ? { ...row, receipt: prior.receipt } : row)
        if (run.record === prior) return prior ? unknown('write_not_dispatched') : blocked('write_not_dispatched')
        const receipt = method.receipt(data, input, row.checkpoint, prior?.receipt)
        if (!receipt) return unknown('invalid_write_receipt')
        run.record = { ...run.record, receipt: method.receiptSchema.parse(receipt), trace }
        await latest.put(run.designId, run.record)
      }
    }
    const result = await method.verify(run.record, read, { signal, pollMs })
    return run.live() ? result : unknown('binding_or_deadline_changed')
  }

  async function settle(method, input, exec, run) {
    let result
    try {
      result = await execute(method, input, exec, run)
    } catch (error) {
      const reason = run.failure ?? (error.name === 'AbortError' ? 'cancelled_or_timed_out' : 'execution_interrupted')
      if (reason === 'execution_interrupted') console.warn(`RedEDA ${method.id}: ${reason}`, error)
      result = run.record ? unknown(reason) : method.query !== undefined && run.trace.length
        ? { status: 'failed', reason } : blocked(reason)
      if (run.failureDetail !== undefined) result = { ...result, detail: run.failureDetail }
    }
    if (run.record) {
      const { reason: _priorFailure, ...record } = run.record
      try {
        const settled = { ...record, phase: result.status, trace: run.trace,
          ...(result.reason ? { reason: result.reason } : {}), ...(result.evidence ? { evidence: result.evidence } : {}) }
        await latest.put(run.designId, settled)
        if (run.owner) await run.owner.archive(settled)
      } catch (error) {
        console.warn(`RedEDA ${method.id}: verification checkpoint unavailable`, error)
        return unknown('checkpoint_unavailable')
      }
    }
    return result
  }

  async function invokeMethod(args, exec) {
    const method = methods.get(args?.skill)
    const input = method?.input.safeParse(args.input)
    if (!input?.success || Object.keys(args).length !== 2) return blocked('invalid_input')
    if (!available(exec.agent)) return blocked('autonomous_project_required')
    const id = designIdOf(exec.agent.id)
    if (active.has(id)) return blocked('capability_busy')
    const owner = segments.get(id)
    if (owner) {
      const ticket = owner.ticket
      if (!ticket || ticket.used || owner.child !== exec.agent.id || ticket.callId !== exec.callId
        || ticket.step.skill !== method.id || !isDeepStrictEqual(ticket.step.input, input.data)) return blocked('design_locked')
      ticket.used = true
    }
    const run = { designId: id, childId: exec.agent.id, trace: [], owner, ordinal: 0 }
    active.set(id, run)
    try {
      run.completion = settle(method, input.data, exec, run)
      const result = await run.completion
      return { skill: method.id, ...result, trace: run.trace,
        ...(['unknown', 'unverified'].includes(result.status) ? { nextStep: stopped } : {}) }
    } finally {
      active.delete(id)
    }
  }

  return {
    available: agent => available(agent) && !!readyBinding(agent.id, projectState.project(agent.id)),
    simulationAvailable(agent) {
      if (!agent || !available(agent)) return false
      const project = projectState.project(agent.id)
      return project?.instance.phase === 'ready' && project.taskPhase !== 'closed'
    },
    reserveWrite, locked: id => designLocked(designIdOf(id)), status, invokeMethod, withSegment, inspectWrites,
    previewSteps(exec, steps) {
      return captureAdmission(exec)(steps)
    },
    async close() {
      closing.abort()
      await Promise.allSettled([...segments.values()].map(owner => owner.done.promise))
      await Promise.allSettled([...active.values()].map(run => run.completion))
      if (journal) await (await journal).close()
      await domain.close()
    },
  }
}
