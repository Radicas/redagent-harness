/** Execution allowlist for the dedicated RedAgent host; ordinary DSH hosts do not mount this bundle. */
const designId = /^rededa-[a-f0-9]{64}$/u
const denied = 'RedAgent 不允许通过这个工具或目标执行任务。请使用已绑定的工程渠道；若缺少能力，报告缺口，不要换用其他工具。'

/** Resolve one canonical direct child address from the controller's persisted catalog. */
export function handoffEntry(entries, name) {
  if (typeof name !== 'string' || !/^pcb-[a-f0-9]{24}$/u.test(name)) return false
  const matches = entries?.filter(entry => entry.name === name)
  if (matches?.length !== 1) return false
  const [entry] = matches
  return designId.test(entry.id) && name === `pcb-${entry.id.slice(7, 31)}`
    && entry.label === `RedPCB project ${entry.id}` && entry.mode === 'continuable' ? entry : undefined
}

/**
 * Enforce the controller and engineer tool permissions at dispatch, including jobs outside a model step.
 * @param ctx - dedicated RedAgent host plugin context with live agents and tools.
 * @param options - checkers for host-owned definitions, managed-child identity, and durable child catalog reads.
 */
export function registerBusinessPolicy(ctx, { isBoundDefinition, isBusinessDefinition = () => false, isInteractionDefinition = () => false,
  isStatusDefinition = () => false, isManagedChild, projectCatalog = agent =>
  ctx.get('sessionProjections')?.snapshot(agent.session, ['subagentCatalog']).values.subagentCatalog }) {
  ctx.tools.guard(({ agent, name, arguments: args, definition }) => {
    if (!agent?.session?.header || ctx.agents.get(agent.id) !== agent || agent.session.id !== agent.id) return denied
    const h = agent.session.header
    const design = designId.test(agent.id)
    const root = !design && h.origin === undefined && h.parentSession === undefined
    const engineer = design && (h.origin === undefined && h.parentSession === undefined || isManagedChild(agent))
    if (!root && !engineer) return denied
    if (name === 'ask_user_question' && (root || h.origin === undefined && ctx.get('permissionPresets')?.current(agent.session) === 'rededa-autonomous')) return
    if (root && (name === 'glob' || name === 'read')) return
    if (root && name === 'pwsh' && ctx.get('permissionPresets')?.current(agent.session) === 'rededa-autonomous') return
    if (name === 'rededa_project' && root) return
    if (root && (name === 'rededa_set_interaction_mode' || name === 'rededa_answer_question')
      && definition && isInteractionDefinition(agent, definition)) return
    if (root && name === 'rededa_project_status' && definition && isStatusDefinition(agent, definition)) return
    if (engineer && name === 'rededa_project_instance' && isManagedChild(agent)) return
    if (engineer && (name === 'pcb_current_design' || name.startsWith('mcp__pcb__')) && definition && isBoundDefinition(agent, definition)) return
    if (engineer && (name === 'rededa_list_skills' || name === 'rededa_read_skill') && definition && isBusinessDefinition(agent, definition)) return
    if (engineer && name === 'rededa_ask_user' && definition && isInteractionDefinition(agent, definition)) return
    if (name === 'send_message') {
      if (root && handoffEntry(projectCatalog(agent), args?.agent)) return
      if (engineer && h.origin === 'subagent' && args?.agent === 'lead') return
    }
    if (name === 'interrupt_agent' && root && handoffEntry(projectCatalog(agent), args?.agent)) return
    return denied
  })
}
