/** Bind a verified PCB design to one durable child of a live controller, without copying Session history. */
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

/** Only live, unseeded, direct PCB project children catalogued under their exact root may use the PCB query. */
export function isProjectChild(ctx, agent) {
  const h = agent?.session?.header
  if (!h || !projectId(agent.id) || ctx.agents.get(agent.id) !== agent || agent.session.id !== agent.id
      || h.origin !== 'subagent' || h.isSeeded || h.delegationDepth !== 1 || !h.parentSession || !h.cwd) return false
  const parent = ctx.agents.get(h.parentSession)
  if (!parent || parent.session.header.origin || projectId(parent.id)) return false
  try { if (ctx.subagents.rootOf(agent) !== parent) return false } catch { return false }
  const descriptor = ctx.sessionProjections.snapshot(agent.session, ['subagent']).values.subagent
  return descriptor?.mode === 'continuable' && descriptor.label === projectLabel(agent.id)
    && agent.session.isOwnSeq(descriptor.seq) && !!catalogEntry(ctx, parent, agent.id)
}

/** Facts the host owns, written into the fresh child's only initial message. Never ask the user for these again. */
export function projectHandoff({ designPath, cwd, task, acceptance }) {
  const lines = [
    'RedPCB project handoff.',
    `Design: ${designPath}`,
    `Workspace: ${cwd}`,
    'The host connects this conversation to the design’s MCP tools; they appear once the editor is verified.',
  ]
  if (task !== undefined) lines.push(`Task: ${task}`)
  if (acceptance !== undefined) lines.push(`Acceptance: ${acceptance}`)
  lines.push('The host supplies these facts. Do not ask the user for the design path, MCP server, port, or tool choices; use the available tools, and report the state when none apply.')
  lines.push('Acknowledge readiness briefly, then wait for the user. Do not run tools, start work, or change the design for this handoff.')
  return lines.join('\n')
}

/** Open a verified design in its workspace. Fresh children get one initial parent message; reopening never sends another. */
export async function attachProject({ ctx, agent, designPath, signal, task, acceptance }) {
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
  if ((record?.origin && (record.origin !== 'subagent' || !entry)) || (!record && entry)) return unavailable('identity_conflict', id)
  signal.throwIfAborted()
  const workspace = await registry.create(cwd)
  const result = { workspaceId: workspace.id, sessionId: id }
  let action = 'restored'
  if (!record) {
    const maxDepth = ctx.subagents.resolveMaxDepth()
    if (maxDepth === 0) return unavailable('delegation_disabled', id)
    signal.throwIfAborted()
    const activation = await ctx.subagents.startActivation({ parent: agent, childId: id, cwd, name: nameFor(id),
      label: projectLabel(id), provider: 'spawn', delivery: 'caller', maxDepth: Math.min(maxDepth ?? 1, 1), signal,
      prompt: [{ type: 'text', text: projectHandoff({ designPath, cwd, task, acceptance }) }],
    })
    // The manager publishes the durable child before returning; a future reopen retries workspace membership, not the handoff.
    void activation.result.catch(error => console.warn('RedPCB child task failed:', error instanceof Error ? error.message : 'unknown error'))
    action = 'created'
  }
  await workspace.attachSession(id)
  if (record && !record.origin) return { status: 'ready', mode: 'legacy', action, ...result }
  return { status: 'ready', mode: 'child', action, ...result, parentSessionId: agent.id, agentName: nameFor(id) }
}
