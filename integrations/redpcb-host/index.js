/** Profile-local Host plugin for RedPCB project launch, read-only design inspection, and the design-bound MCP connection. */
import { createActionHandoffs } from './action-handoff.js'
import { loadBusinessActions } from './business-actions.js'
import { loadBusinessCapabilities } from './business-capabilities.js'
import { registerBusinessPolicy } from './business-policy.js'
import { createWriteProposals } from './write-proposals.js'
import { registerControllerApproval, requestDelegatedWrite } from './controller-approval.js'
import { createEngineerAuthorization } from './engineer-authorization.js'
import { fileOperationScope, supportsEngineerFileTool } from './engineer-files.js'
import { readFileSync } from 'node:fs'
import { registerDesignTool } from './tool.js'
import { registerProjectTool } from './project-tool.js'
import { launchRedPcb } from './launcher.js'
import { attachProject, isProjectChild } from './project-agent.js'
import { reserveProjectWindow } from './reservation.js'
import { createAdapterRegistry } from './adapters/registry.js'
import { pcbAdapter } from './adapters/pcb.js'
import { createBindings, waitForBinding } from './binding.js'
import { registerMcpTools } from './mcp-tools.js'
import { registerBindingPrompt } from './prompt.js'

export const name = 'redagent-redpcb-host'
export const inject = ['tools', 'agents']

const projectSessionPattern = /^rededa-[a-f0-9]{64}$/u

/** Mount the design tool and binding without changing presets, global MCP servers, or other profiles. */
export function apply(ctx, config = {}) {
  // A minimal profile retains its legacy read-only companion sessions even if project handoff services are absent.
  let checkChild = () => false
  const controllerOf = child => checkChild(child) ? ctx.agents.get(child.session.header.parentSession) : undefined
  const proposals = createWriteProposals({ isCurrent: ({ child, parent, generation }) => controllerOf(child) === parent && bindings.currentSession(child.id) === generation })
  ctx.effect(() => () => proposals.clear(), 'rededa: withdraw pending write proposals')
  const actions = loadBusinessActions({ includeDevelopment: config.includeDevelopmentActions === true })
  const capabilities = loadBusinessCapabilities()
  const authorizeLocal = async (exec, name, args) => {
    if (bindingId(exec.agent) !== exec.agent.id) return false
    const entry = bindings.ensure(exec.agent.id, exec.signal)
    if (entry.status !== 'ready') return false
    const scope = actionScope(exec.agent.id)
    const signal = scope?.signal ? AbortSignal.any([exec.signal, scope.signal]) : exec.signal
    return authorize({...exec,signal}, name, {scope, generation:entry.session, designPath:entry.designPath, args})
  }
  const handoffs = createActionHandoffs(ctx, actions, {
    authorizeLocal,
    awaitBinding: (sessionId, signal) => waitForBinding(bindings, sessionId, signal),
  })
  const actionScope = id => {
    const agent = ctx.agents.get(id)
    const header = agent?.session?.header
    return header && header.origin === undefined && header.parentSession === undefined ? undefined : handoffs.get(agent) ?? null
  }
  const authorize = createEngineerAuthorization(ctx, { controllerOf,
    current:(agent, details) => bindingId(agent) === agent.id && bindings.currentSession(agent.id) === details.generation
      && details.generation !== undefined && actionScope(agent.id) === details.scope,
    confirm:(parent, exec, tool, details) => requestDelegatedWrite(ctx, proposals, parent, exec, tool, details),
  })
  const bindings = createBindings({
    adapters: createAdapterRegistry([pcbAdapter]),
    allowWrites: config.exposeWrites === true,
    capabilities,
    actions,
    actionScope, fileOperationScope, supportsTool:supportsEngineerFileTool, authorize,
    onSessionClosed: session => proposals.disposeGeneration(session),
    ownsSession: (agent, id) => bindingId(agent) === id,
    tools: Array.isArray(config.exposeTools) ? config.exposeTools : undefined,
  })
  const bindingId = agent => {
    if (!agent || typeof agent.id !== 'string' || !projectSessionPattern.test(agent.id)) return undefined
    if (ctx.agents.get(agent.id) !== agent || agent.session?.id !== agent.id) return undefined
    // Legacy standalone design conversations stay bindable; an unrelated subagent never is.
    const header = agent.session.header
    if (!header || (header.origin !== undefined || header.parentSession !== undefined) && !checkChild(agent)) return undefined
    return agent.session.id
  }
  const projectSessionId = session => session === undefined ? undefined : bindingId(ctx.agents.get(session.id))

  registerBusinessPolicy(ctx, {
    isManagedChild: agent => checkChild(agent),
    isBoundDefinition: (agent, definition) => bindingId(agent) !== undefined && (definition === designDefinition || bindings.ensure(agent.id).definitions.includes(definition)),
    isBusinessDefinition: (agent, definition) => handoffs.isDefinition(agent, definition),
  })
  const designDefinition = registerDesignTool(ctx, async (id, signal, live) => {
    const info = bindings.describe(id)
    const session = bindings.currentSession(id)
    if (!live() || !session) return {status:'unavailable',reason:'binding_changed'}
    try {
      const reply = await session.call('ecad_design_inspect_v1', {}, signal, live)
      const design = reply?.structuredContent?.design
      const filename = info.designPath.split(/[\\/]/u).pop().toLowerCase()
      if (!live() || reply?.isError || design?.open !== true || typeof design.name !== 'string' || ![filename,filename.slice(0,-5)].includes(design.name.toLowerCase())) return {status:'unavailable', reason:'mismatch'}
      return {status:'verified',designPath:info.designPath,designName:design.name}
    } catch (error) { return {status:'unavailable',reason:signal.aborted?'aborted':'disconnected'} }
  }, (_ctx, agent) => checkChild(agent), authorizeLocal, bindings.describe)
  registerMcpTools(ctx, { bindings, projectSessionId })
  ctx.inject(['systemPrompt'], inner => {
    const source = new URL('../../rededa_bussiness_package/主控Agent/skill.md', import.meta.url)
    const body = readFileSync(source, 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/u, '').trim()
    if (!body) throw new Error(`RedAgent controller instructions are empty: ${source}`)
    const development = config.includeDevelopmentActions === true
      ? readFileSync(new URL('../../rededa_bussiness_package/主控Agent/development.md', import.meta.url), 'utf8').trim()
      : ''
    if (config.includeDevelopmentActions === true && !development) throw new Error('RedAgent development controller instructions are empty')
    inner.systemPrompt.section({
      name: 'rededa:controller', order: 3090, interpolate: false,
      text: ({ session }) => session?.header && session.header.origin === undefined && !projectSessionPattern.test(session.id)
        ? `${body}${development ? `\n\n${development}` : ''}` : '',
    })
    registerBindingPrompt(inner, { bindings, projectSessionId })
  })
  ctx.on('agent/created', ({ agent }) => {
    const id = agent?.session?.id
    agent.ctx?.effect?.(() => () => {
      handoffs.disposeAgent(agent)
      proposals.disposeAgent(agent)
      if (typeof id === 'string' && projectSessionPattern.test(id)) bindings.dispose(id)
    }, 'redpcb: release approvals and design bindings with their Agent')
  })
  ctx.inject(['workspaceRegistry', 'sessionPersistence', 'sessions', 'sessionProjections', 'subagents', 'workingDirectory', 'sandboxPolicy'], inner => {
    inner.effect(() => {
      checkChild = agent => isProjectChild(inner, agent)
      return () => { checkChild = () => false }
    })
    handoffs.register(inner, checkChild)
    registerControllerApproval(inner, proposals)
    registerProjectTool(inner, { launch: launchRedPcb, attach: attachProject, reserve: reserveProjectWindow })
  })
}
