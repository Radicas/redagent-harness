/** Execution allowlist for the dedicated RedAgent host; ordinary DSH hosts do not mount this bundle. */
import { rededaMode } from './approval.js'

const designId = /^rededa-[a-f0-9]{64}$/u
const engineeringTools = new Set(['read', 'read_image', 'glob', 'grep', 'write', 'edit', 'apply_patch', 'pwsh', 'bash'])
const localMutations = new Set(['write', 'edit', 'apply_patch', 'pwsh', 'bash'])
const denied = 'RedAgent 不允许通过这个工具或目标执行任务。请使用已绑定的工程渠道；若缺少能力，报告缺口，不要换用其他工具。'

/**
 * Resolve project access from the owning controller's permission selection, independent of question routing.
 * @param ctx - host with the live agent registry and permission presets.
 * @param agent - candidate engineering agent.
 * @param isVerifiedChild - checks live assignment and verified ownership in this host.
 * @returns whether this child may run local tools and use the full bound editor catalog.
 */
export function hasAutonomousAccess(ctx, agent, isVerifiedChild) {
  if (!agent || !isVerifiedChild(agent)) return false
  const parent = ctx.agents.get(agent.session.header.parentSession)
  return !!parent && rededaMode(ctx, parent.session) === 'rededa-autonomous'
}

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
  isCapabilityDefinition = () => false, writesLocked = () => false, ownsAddress = () => false,
  isStatusDefinition = () => false, isManagedChild, isVerifiedChild, projectCatalog = agent =>
  ctx.get('sessionProjections')?.snapshot(agent.session, ['subagentCatalog']).values.subagentCatalog }) {
  const directEngineers = new WeakSet()
  ctx.on('subagent/input-route', (agent, direct) => {
    directEngineers.delete(agent)
    if (!designId.test(agent.id) || !isManagedChild(agent)) return
    if (!direct) return { summarize: projectSummary }
    directEngineers.add(agent)
    return 'local'
  })
  // The dedicated host denies the generic skill loader. Its automatic catalog can require that very tool.
  ctx.on('agent/pre-step', async (_event, next) => {
    const decision = await next()
    if (decision.kind === 'reject') return decision
    const messages = decision.messages.filter(message => message.source?.kind !== 'skill-catalog')
    return messages.length === decision.messages.length ? decision : { ...decision, messages }
  }, { prepend: true })
  ctx.tools.guard(({ agent, name, arguments: args, definition }) => {
    if (!agent?.session?.header || ctx.agents.get(agent.id) !== agent || agent.session.id !== agent.id) return denied
    const h = agent.session.header
    const design = designId.test(agent.id)
    const root = !design && h.origin === undefined && h.parentSession === undefined
    const engineer = design && (h.origin === undefined && h.parentSession === undefined || isManagedChild(agent))
    if (!root && !engineer) return denied
    if (name === 'todo_write' && (root || h.origin === 'subagent')) return
    if (name === 'ask_user_question' && (root || h.origin === undefined && ctx.get('permissionPresets')?.current(agent.session) === 'rededa-autonomous')) return
    if (root && (name === 'glob' || name === 'read')) return
    if (root && name === 'pwsh' && ctx.get('permissionPresets')?.current(agent.session) === 'rededa-autonomous') return
    if (engineer && localMutations.has(name) && writesLocked(agent.id)) return '当前工程有待核验的操作，请先只读复核，不要继续写入。'
    if (engineer && engineeringTools.has(name) && hasAutonomousAccess(ctx, agent, isVerifiedChild)) return
    if (engineer && definition && isCapabilityDefinition(agent, definition)) return
    if (name === 'rededa_project' && root) return
    if (root && (name === 'rededa_set_interaction_mode' || name === 'rededa_answer_question')
      && definition && isInteractionDefinition(agent, definition)) return
    if (root && name === 'rededa_project_status' && definition && isStatusDefinition(agent, definition)) return
    if (engineer && name === 'rededa_project_instance' && isManagedChild(agent)) return
    if (engineer && (name === 'pcb_current_design' || name.startsWith('mcp__pcb__')) && definition && isBoundDefinition(agent, definition)) return
    if (engineer && (name === 'rededa_list_skills' || name === 'rededa_read_skill') && definition && isBusinessDefinition(agent, definition)) return
    if (engineer && name === 'rededa_ask_user' && definition && isInteractionDefinition(agent, definition)) return
    if (root && (name === 'send_message' || name === 'interrupt_agent')) {
      const target = handoffEntry(projectCatalog(agent), args?.agent)
      if (target && ownsAddress(agent, target.id)) return
    }
    if (name === 'send_message' && engineer && h.origin === 'subagent' && args?.agent === 'lead') {
      if (directEngineers.has(agent)) return '用户直接提问，请在当前工程会话回答，不向主控发送报告。'
      if (typeof args.message === 'string' && !/^【(?:进度|求助|异常|确认)】\s*\S/u.test(args.message)) return '完成时直接给出最终答复，Host 自动交付摘要。仅中途进度、求助、异常或确认使用相应前缀。'
      return
    }
    return denied
  })
}

/** Only an explicit first-line summary can replace the report. */
function projectSummary(text) {
  const first = text.trim().split(/\r?\n/u, 1)[0].trim()
  if (/^摘要：\s*\S/u.test(first) && first.length <= 240) return first
  return '工程师未提供合规摘要，结果待核对。请查看工程师会话中的完整报告。'
}
