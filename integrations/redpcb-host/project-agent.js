/** Bind one durable RedEDA project child to its exact controller, workspace, and assignment. */
import { rededaDesignIdentity } from './identity.mjs'

const key = value => typeof value === 'string' ? value.replaceAll('\\', '/').toLowerCase() : undefined
const projectLabel = id => `RedPCB project ${id}`
const nameFor = id => `pcb-${id.slice(7, 31)}`
const projectId = id => /^rededa-[a-f0-9]{64}$/u.test(id)
const unavailable = (reason, sessionId) => ({ status: 'unavailable', reason, ...(sessionId ? { sessionId } : {}) })

function catalogEntry(ctx, parent, id) {
  return ctx.sessionProjections.snapshot(parent.session, ['subagentCatalog']).values.subagentCatalog
    ?.find(entry => entry.id === id && entry.mode === 'continuable' && entry.label === projectLabel(id) && entry.name === nameFor(id))
}

/** Only live, unseeded, direct project children catalogued under their exact controller own RedEDA. */
export function isProjectChild(ctx, agent) {
  const header = agent?.session?.header
  if (!header || !projectId(agent.id) || ctx.agents.get(agent.id) !== agent || agent.session.id !== agent.id
      || header.origin !== 'subagent' || header.isSeeded || header.delegationDepth !== 1 || !header.parentSession || !header.cwd) return false
  const parent = ctx.agents.get(header.parentSession)
  if (!parent || parent.session.header.origin || projectId(parent.id)) return false
  try { if (ctx.subagents.rootOf(agent) !== parent) return false } catch { return false }
  const descriptor = ctx.sessionProjections.snapshot(agent.session, ['subagent']).values.subagent
  return descriptor?.mode === 'continuable' && descriptor.label === projectLabel(agent.id)
    && agent.session.isOwnSeq(descriptor.seq) && !!catalogEntry(ctx, parent, agent.id)
}

/** Render the host-owned initial or continuation assignment for the project child. */
export function projectHandoff({ designPath, cwd, assignment }) {
  const lines = [
    'RedEDA project assignment.',
    `Design: ${designPath}`,
    `Workspace: ${cwd}`,
    `Required first action: call rededa_project_instance with ${JSON.stringify({ action: assignment.action, path: designPath })}.`,
    'After the tool reports ready, begin the assigned engineering work immediately with the project tools available in this conversation.',
    'When user input is required, call rededa_ask_user. Do not call the generic ask_user_question tool or ask the controller by ordinary message.',
  ]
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
export async function attachProject({ ctx, agent, designPath, signal, assignment, projectState }) {
  if (!agent || ctx.agents.get(agent.id) !== agent || agent.session.id !== agent.id || agent.session.header.origin || projectId(agent.id)) {
    return unavailable('not_controller')
  }
  const { id, cwd } = await rededaDesignIdentity(designPath)
  const registry = ctx.workspaceRegistry
  signal.throwIfAborted()
  if (registry.archivedSessionIds.includes(id)) return unavailable('archived', id)
  const record = ctx.sessions.get(id)?.header ?? (await ctx.sessionPersistence.stat(id, { signal }))?.header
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
    await projectState.assign(persisted)
  } catch (error) {
    const reason = ({ OWNERSHIP_CONFLICT: 'ownership_conflict', PROJECT_BUSY: 'project_busy',
      QUESTION_PENDING: 'question_pending', PROJECT_CLOSED: 'project_closed' })[error?.code] ?? 'state_unavailable'
    return unavailable(reason, id)
  }
  const result = { workspaceId: workspace.id, sessionId: id, mode: 'child', parentSessionId: agent.id, agentName: nameFor(id) }
  let action = 'restored'
  try {
    if (!record) {
      const activation = await ctx.subagents.startActivation({ parent: agent, childId: id, cwd, name: nameFor(id),
        label: projectLabel(id), provider: 'spawn', delivery: 'caller', maxDepth: Math.min(maxDepth ?? 1, 1), signal,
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
    await workspace.attachSession(id)
    return { status: 'assigned', action, ...result }
  } catch {
    try { await markAssignmentFailure(projectState, id, 'CHILD_ASSIGNMENT_FAILED') }
    catch (stateError) { console.warn('RedEDA child assignment state update failed:', stateError) }
    return unavailable('handoff_unavailable', id)
  }
}
