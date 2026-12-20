/** Bind one durable RedEDA project child to its exact controller, workspace, and assignment. */
import { executionId, rededaDesignIdentity } from './identity.mjs'

const key = value => typeof value === 'string' ? value.replaceAll('\\', '/').toLowerCase() : undefined
const projectLabel = id => `RedPCB project ${id}`
const nameFor = id => `pcb-${id.slice(7, 31)}`
const projectId = id => /^rededa-[a-f0-9]{64}$/u.test(id)
const unavailable = (reason, sessionId) => ({ status: 'unavailable', reason, ...(sessionId ? { sessionId } : {}) })

function catalogEntry(ctx, parent, id) {
  return ctx.sessionProjections.snapshot(parent.session, ['subagentCatalog']).values.subagentCatalog
    ?.find(entry => entry.id === id && entry.mode === 'continuable' && entry.label === projectLabel(id) && entry.name === nameFor(id))
}

function liveProjectChild(ctx, agent) {
  const header = agent?.session?.header
  if (!header || !projectId(agent.id) || ctx.agents.get(agent.id) !== agent || agent.session.id !== agent.id
      || header.origin !== 'subagent' || header.isSeeded || header.delegationDepth !== 1 || !header.parentSession || !header.cwd) return undefined
  const parent = ctx.agents.get(header.parentSession)
  if (!parent || parent.session.header.origin || projectId(parent.id)) return undefined
  try { if (ctx.subagents.rootOf(agent) !== parent) return undefined } catch { return undefined }
  const descriptor = ctx.sessionProjections.snapshot(agent.session, ['subagent']).values.subagent
  return descriptor?.mode === 'continuable' && descriptor.label === projectLabel(agent.id)
    && agent.session.isOwnSeq(descriptor.seq) ? { parent, descriptor } : undefined
}

/**
 * Check the strict parent-catalog identity used for controller addressing and status conflict detection.
 * @param ctx - RedEDA Host context with live Agents, projections, and subagent lineage.
 * @param agent - candidate live Agent.
 * @returns whether the exact parent catalog currently names this project child.
 */
export function isProjectChild(ctx, agent) {
  const live = liveProjectChild(ctx, agent)
  return live !== undefined && !!catalogEntry(ctx, live.parent, agent.id)
}

/**
 * Check live lineage and durable assignment without waiting for the parent catalog projection.
 * @param ctx - RedEDA Host context with live Agents, projections, and subagent lineage.
 * @param projectState - durable RedEDA project state.
 * @param agent - candidate live Agent.
 * @returns whether the Agent is the assigned child for its exact controller.
 */
export function isAssignedProjectChild(ctx, projectState, agent) {
  const live = liveProjectChild(ctx, agent)
  if (live === undefined) return false
  const project = projectState.project(agent.id)
  return project?.projectId === agent.id && project.childSessionId === agent.id
    && project.controllerSessionId === live.parent.id
}

/**
 * Require exact live durable ownership plus the current Host lifecycle's verification.
 * @param ctx - RedEDA Host context with live Agents, projections, and subagent lineage.
 * @param projectState - durable RedEDA project state.
 * @param agent - candidate live Agent.
 * @returns whether project capabilities may operate for this child.
 */
export function isVerifiedProjectChild(ctx, projectState, agent) {
  return isAssignedProjectChild(ctx, projectState, agent) && projectState.isOwnershipVerified(agent.id)
}

/**
 * Project task status follows each actual child-run start and terminal outcome.
 * @param ctx - RedEDA Host context publishing subagent lifecycle events.
 * @param projectState - durable RedEDA project state.
 * @returns the disposer for the terminal listener; the context owns both registrations.
 */
export function registerProjectTaskLifecycle(ctx, projectState) {
  const update = async (info, phase) => {
    const project = projectState.project(info.id)
    if (project?.projectId !== info.id || project.controllerSessionId !== info.parentSessionId) return
    try { await projectState.setTaskPhase(info.id, phase) }
    catch (error) {
      if (error?.code !== 'QUESTION_PENDING') console.warn('RedEDA project task outcome could not be recorded:', error)
    }
  }
  ctx.on('subagent/start', info => update(info, 'working'))
  return ctx.on('subagent/end', info => update(info,
    info.stopReason === 'completed' ? 'completed' : info.stopReason === 'aborted' ? 'interrupted' : 'failed'))
}

/**
 * Resume only the recorded controller for a direct owner prompt after a Host restart.
 * @param ctx - Web Host with the ordinary Session resolver.
 * @param projectState - Current durable design assignments.
 */
export function registerProjectPromptRecovery(ctx, projectState) {
  ctx.on('subagent/prepare-owner-prompt', async (childId, signal) => {
    if (!projectId(childId)) return
    const project = projectState.project(childId)
    if (project?.childSessionId !== childId || project.projectId !== childId) return
    const parent = project.controllerSessionId
    const archived = ctx.workspaceRegistry.archivedSessionIds
    if (ctx.agents.get(parent) || archived.includes(parent) || archived.includes(childId)) return
    signal.throwIfAborted()
    const result = await ctx.sessionController.resolveAgent(parent)
    if ('error' in result) throw result.error
    signal.throwIfAborted()
    if (projectState.project(childId)?.controllerSessionId !== parent || !catalogEntry(ctx, result.agent, childId)) {
      throw new Error('RedEDA 工程归属已变化，请从当前主控重新打开工程会话。')
    }
  })
}

/** Render the host-owned initial or continuation assignment for the project child. */
export function projectHandoff({ designPath, cwd, assignment }) {
  const lines = [
    'RedEDA project assignment.',
    `Design: ${designPath}`,
    `Workspace: ${cwd}`,
    `Required first action: call rededa_project_instance with ${JSON.stringify({ action: assignment.action, path: designPath })}.`,
    'After the tool reports ready, begin the assigned engineering work immediately with the project tools available in this conversation.',
    'Use rededa_read_skill for engineering instructions. Progress tracking is optional. If a bookkeeping tool fails, leave it unused and continue independent engineering work. Do not spend a turn announcing each step.',
    'When the binding reports autonomous access, use local files and shell commands directly for project inputs and outputs. Keep PCB edits on the bound editor.',
    'When user input is required, call rededa_ask_user. Do not call the generic ask_user_question tool or ask the controller by ordinary message.',
    'Use a documented equivalent method when available within the assignment. If only an independent step is blocked, explain the failure and missing result, and ask whether to skip that step or stop. Continue on the same design only after explicit agreement. Report skipped steps separately.',
    'A pending, cancelled or unavailable question is not consent. If there is no question provider, leave the actual question and choices in this conversation and pause. Never skip required prerequisites, override a policy denial or repeat a write with unknown outcome.',
  ]
  if (assignment.scenario === 'circuit-evidence') lines.push('This is read-only circuit analysis. Finish by calling rededa_submit_circuit_report. Connection evidence does not establish function, signal direction, series topology, component ownership, or placement requirements.')
  if (assignment.originalRequest !== undefined) lines.push(`Original request: ${assignment.originalRequest}`)
  if (assignment.objective !== undefined) lines.push(`Objective: ${assignment.objective}`)
  if (assignment.background !== undefined) lines.push(`Background: ${assignment.background}`)
  if (assignment.constraints !== undefined) lines.push(`Constraints: ${assignment.constraints}`)
  if (assignment.acceptance !== undefined) lines.push(`Acceptance: ${assignment.acceptance}`)
  if (assignment.unresolvedQuestions?.length) lines.push(`Unresolved questions: ${assignment.unresolvedQuestions.join(' | ')}`)
  lines.push('The host owns the design path, workspace, editor identity, and tool selection. Do not ask the user for those values or use another launch mechanism.')
  return lines.join('\n')
}

async function markAssignmentFailure(projectState, id, code) {
  const project = projectState.project(id)
  await projectState.setTaskPhase(id, 'failed')
  if (project?.instance.phase === 'not-started') await projectState.setInstance(id, { phase: 'failed', failureCode: code })
}

/** Create or resume the exact durable child and deliver the full project assignment. */
export async function attachProject({ ctx, agent, designPath, signal, assignment, projectState, reportToController = false, timings,
  locked = () => false, publishRoute }) {
  if (!agent || ctx.agents.get(agent.id) !== agent || agent.session.id !== agent.id || agent.session.header.origin || projectId(agent.id)) {
    return unavailable('not_controller')
  }
  const { id: designId, cwd } = await rededaDesignIdentity(designPath)
  const registry = ctx.workspaceRegistry
  signal.throwIfAborted()
  const header = async childId => ctx.sessions.get(childId)?.header ?? (await ctx.sessionPersistence.stat(childId, { signal }))?.header
  const original = await header(designId)
  const current = projectState.design?.(designId)
  const previousId = current?.childSessionId ?? designId
  const switching = (current?.controllerSessionId ?? original?.parentSession ?? agent.id) !== agent.id
  const canSwitch = () => !signal.aborted && ctx.agents.get(agent.id) === agent && !ctx.agents.get(previousId)
    && !locked(designId) && (projectState.design?.(designId)?.childSessionId ?? designId) === previousId
  if (registry.archivedSessionIds.includes(designId) || registry.archivedSessionIds.includes(previousId)) return unavailable('archived')
  if (original && key(original.cwd) !== key(cwd)) return unavailable('directory_conflict')
  if (original && !original.origin) return unavailable('legacy_session_requires_migration')
  if (original && (original.origin !== 'subagent' || !original.parentSession || original.isSeeded || original.delegationDepth !== 1)) {
    return unavailable('identity_conflict')
  }
  if (switching && assignment.action !== 'open') return unavailable('already_exists')
  if (switching && locked(designId)) return unavailable('pending_capability')
  if (switching && !canSwitch()) return unavailable('project_busy')
  const id = original && original.parentSession !== agent.id ? executionId(designId, agent.id) : designId
  if (registry.archivedSessionIds.includes(id)) return unavailable('archived', id)
  const record = id === designId ? original : await header(id)
  const entry = catalogEntry(ctx, agent, id)
  if (record && key(record.cwd) !== key(cwd)) return unavailable('directory_conflict', id)
  if (record?.origin === 'subagent' && record.parentSession !== agent.id) return unavailable('parent_conflict', id)
  if (record && !record.origin) return unavailable('legacy_session_requires_migration', id)
  if ((record?.origin && (record.origin !== 'subagent' || !entry)) || (!record && entry)) return unavailable('identity_conflict', id)
  const maxDepth = ctx.subagents.resolveMaxDepth()
  if (!record && maxDepth === 0) return unavailable('delegation_disabled', id)
  signal.throwIfAborted()
  const workspace = await registry.create(cwd)
  const persisted = {
    projectId: id,
    childSessionId: id,
    controllerSessionId: agent.id,
    designPath,
    workspacePath: cwd,
    assignment,
  }
  try {
    await projectState.assign(persisted, { designId, canSwitch })
  } catch (error) {
    const reason = ({ OWNERSHIP_CONFLICT: 'ownership_conflict', PROJECT_BUSY: 'project_busy',
      QUESTION_PENDING: 'question_pending', PROJECT_CLOSED: 'project_closed', OUTCOME_UNKNOWN: 'outcome_unknown',
      ALREADY_EXISTS: 'already_exists' })[error?.code] ?? 'state_unavailable'
    return unavailable(reason, id)
  }
  const result = { designId, workspaceId: workspace.id, sessionId: id, mode: 'child', parentSessionId: agent.id, agentName: nameFor(id) }
  let action = 'restored'
  try {
    if (assignment.scenario === 'pcb-min-loop') timings?.assign(agent.id, id)
    if (!record) {
      const activation = await ctx.subagents.startActivation({ parent: agent, childId: id, cwd, workspaceFromCwd: true, name: nameFor(id),
        label: projectLabel(id), provider: 'spawn', delivery: reportToController || switching ? 'parent' : 'caller', maxDepth: Math.min(maxDepth ?? 1, 1), signal,
        prompt: [{ type: 'text', text: projectHandoff({ designPath, cwd, assignment }) }],
      })
      void activation.result.catch(async error => {
        try { await markAssignmentFailure(projectState, id, 'CHILD_ACTIVATION_FAILED') }
        catch (stateError) { console.warn('RedEDA child activation and state update failed:', error, stateError) }
      })
      action = 'created'
    } else {
      result.messageId = await ctx.subagents.sendMessage(agent, id, [
        { type: 'text', text: projectHandoff({ designPath, cwd, assignment }) },
      ], { signal })
    }
    try {
      await workspace.attachSession(id)
      if (publishRoute) await publishRoute({ designId, childId: id, controllerId: agent.id })
    } catch {
      return { status: 'assigned', action, ...result, warning: 'companion_route_unavailable' }
    }
    return { status: 'assigned', action, ...result }
  } catch {
    try { await markAssignmentFailure(projectState, id, 'CHILD_ASSIGNMENT_FAILED') }
    catch (stateError) { console.warn('RedEDA child assignment state update failed:', stateError) }
    return unavailable('handoff_unavailable', id)
  }
}
