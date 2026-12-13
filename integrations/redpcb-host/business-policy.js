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
 * @param options - checker for host-owned bound definitions, managed-child identity, and durable child catalog reads.
 */
export function registerBusinessPolicy(ctx, { isBoundDefinition, isBusinessDefinition = () => false, isManagedChild, projectCatalog = agent =>
  ctx.get('sessionProjections')?.snapshot(agent.session, ['subagentCatalog']).values.subagentCatalog }) {
  ctx.tools.guard(({ agent, name, arguments: args, definition }) => {
    if (!agent?.session?.header || ctx.agents.get(agent.id) !== agent || agent.session.id !== agent.id) return denied
    const h = agent.session.header
    const design = designId.test(agent.id)
    const root = !design && h.origin === undefined && h.parentSession === undefined
    const engineer = design && (h.origin === undefined && h.parentSession === undefined || isManagedChild(agent))
    if (!root && !engineer) return denied
    if (name === 'ask_user_question') {
      if (root) return
      if (h.origin !== 'subagent' && ctx.get('permissionPresets')?.current(agent.session) === 'rededa-autonomous') return
      return '受管工程师请通过 send_message 向主控转达问题，由主控询问用户。'
    }
    if (root && (name === 'glob' || name === 'read')) return
    if (root && name === 'pwsh') {
      if (ctx.get('permissionPresets')?.current(agent.session) === 'rededa-autonomous') return
      return '仅选择「自主」模式的主控可以执行 PowerShell。查找文件请用 glob，读取文件请用 read。'
    }
    if ((name === 'rededa_project' || name === 'rededa_approve_write' || name === 'rededa_assign_action') && root) return
    if (engineer && (name === 'pcb_current_design' || name.startsWith('mcp__pcb__')) && definition && isBoundDefinition(agent, definition)) return
    if (engineer && name === 'rededa_read_skill' && definition && isBusinessDefinition(agent, definition)) return
    if (name === 'send_message') {
      if (root && handoffEntry(projectCatalog(agent), args?.agent)) return
      if (engineer && h.origin === 'subagent' && args?.agent === 'lead') return
    }
    return denied
  })
}
