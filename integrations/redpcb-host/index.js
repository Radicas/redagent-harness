/** Profile-local Host plugin for RedPCB project launch, read-only design inspection, and the design-bound MCP connection. */
import { loadBusinessActions } from './business-actions.js'
import { loadBusinessCapabilities } from './business-capabilities.js'
import { hasAutonomousAccess, registerBusinessPolicy } from './business-policy.js'
import { approveOnce, rededaMode, registerModeSelection } from './approval.js'
import { createEngineerAuthorization } from './engineer-authorization.js'
import { fileOperationScope, supportsEngineerFileTool } from './engineer-files.js'
import { validLoopImport } from './min-loop.js'
import { readFileSync } from 'node:fs'
import { registerDesignTool } from './tool.js'
import { registerProjectTool } from './project-tool.js'
import { registerProjectInstanceTool } from './project-instance-tool.js'
import { launchRedPcb } from './launcher.js'
import { attachProject, isAssignedProjectChild, isVerifiedProjectChild, registerProjectPromptRecovery, registerProjectTaskLifecycle } from './project-agent.js'
import { publishProjectRoute, reserveProjectWindow } from './reservation.js'
import { createAdapterRegistry } from './adapters/registry.js'
import { pcbAdapter } from './adapters/pcb.js'
import { createBindings, waitForBinding } from './binding.js'
import { registerMcpTools } from './mcp-tools.js'
import { registerBindingPrompt } from './prompt.js'
import { openProjectState } from './project-state.js'
import { registerSkillCatalog } from './skill-catalog.js'
import { registerInteractionRouter } from './interaction-router.js'
import { registerProjectStatusTool } from './project-status-tool.js'
import { registerCircuitEvidence } from './circuit-evidence.js'
import { registerCapabilities } from './capabilities/index.js'
import { projectSnapshot } from './capabilities/project-snapshot.js'
import { schematicReader } from './capabilities/schematic-source.js'
import { join } from 'node:path'
import { registerPerformance } from './performance/host.js'
import { buildMetadata } from './performance/metadata.js'
import { createOutput } from './performance/output.js'

export const name = 'redagent-redpcb-host'
export const inject = ['tools', 'agents']

const projectSessionPattern = /^rededa-[a-f0-9]{64}$/u

/** Mount the design tool and binding without changing presets, global MCP servers, or other profiles. */
export function apply(ctx, config = {}) {
  const defaultInteractionMode = config.defaultInteractionMode ?? 'autonomous'
  if (!['autonomous', 'restricted'].includes(defaultInteractionMode)) {
    throw new RangeError(`Unsupported RedEDA defaultInteractionMode: ${String(defaultInteractionMode)}`)
  }
  // A minimal profile retains its legacy read-only companion sessions even if project handoff services are absent.
  let checkAssignedChild = () => false
  let checkVerifiedChild = () => false
  let projectOf = () => undefined
  let designIdOf = id => id
  let interactionDefinitionCheck = () => false
  let statusDefinitionCheck = () => false
  let authorizeExternal = () => false
  let runtime
  let circuitDefinitionCheck = () => false
  const actions = loadBusinessActions({ includeDevelopment: config.includeDevelopmentActions === true })
  const capabilities = loadBusinessCapabilities()
  const skillCatalog = registerSkillCatalog(ctx, { actions, isManagedChild: agent => checkVerifiedChild(agent) })
  const bindings = createBindings({
    adapters: createAdapterRegistry([pcbAdapter]),
    allowWrites: config.exposeWrites === true,
    capabilities,
    designIdOf: id => designIdOf(id),
    ownsSession: (agent, id) => bindingId(agent) === id,
    directWrites: agent => checkVerifiedChild(agent),
    reserveWrite: (exec, args) => runtime ? runtime.reserveWrite(exec, args)
      : exec.agent.session.header.origin === undefined ? () => true : undefined,
    autonomousAccess: id => hasAutonomousAccess(ctx, ctx.agents.get(id), checkVerifiedChild),
    async fileOperationScope(name, args, path, autonomous, id) {
      if (name === 'import_netlist') {
        const assignment = projectOf(id)?.assignment
        if (assignment?.scenario === 'pcb-min-loop' && assignment.netlistV3Sha256) {
          if (!autonomous || !await validLoopImport(path, args, assignment.netlistV3Sha256)) return { kind: 'blocked' }
          return { kind: 'inside', scope: assignment.netlistV3Sha256 }
        }
      }
      return fileOperationScope(name, args, path, autonomous)
    },
    supportsTool: supportsEngineerFileTool,
    authorize: (exec, name, reason, details) => details.external && checkVerifiedChild(exec.agent)
      ? authorizeExternal(exec, name, details)
      : approveOnce(ctx, exec, name, reason),
    tools: Array.isArray(config.exposeTools) ? config.exposeTools : undefined,
  })
  const bindingId = agent => {
    if (!agent || typeof agent.id !== 'string' || !projectSessionPattern.test(agent.id)) return undefined
    if (ctx.agents.get(agent.id) !== agent || agent.session?.id !== agent.id) return undefined
    // Legacy standalone design conversations stay bindable; an unrelated subagent never is.
    const header = agent.session.header
    if (!header || (header.origin !== undefined || header.parentSession !== undefined) && !checkVerifiedChild(agent)) return undefined
    return agent.session.id
  }
  const projectSessionId = session => session === undefined ? undefined : bindingId(ctx.agents.get(session.id))
  const projectCatalog = agent => ctx.get('sessionProjections')?.snapshot(agent.session, ['subagentCatalog']).values.subagentCatalog

  registerBusinessPolicy(ctx, {
    isManagedChild: agent => checkAssignedChild(agent),
    ownsAddress: (agent, id) => projectOf(id)?.controllerSessionId === agent.id,
    isVerifiedChild: agent => checkVerifiedChild(agent),
    isBoundDefinition: (agent, definition) => bindingId(agent) !== undefined
      && (definition === designDefinition || bindings.ensure(agent.id).definitions.includes(definition)),
    isBusinessDefinition: (agent, definition) => skillCatalog.isDefinition(agent, definition),
    isCapabilityDefinition: (agent, definition) => runtime?.isDefinition(agent, definition) || circuitDefinitionCheck(agent, definition),
    writesLocked: id => runtime?.locked(id) === true,
    isInteractionDefinition: (agent, definition) => interactionDefinitionCheck(agent, definition),
    isStatusDefinition: (agent, definition) => statusDefinitionCheck(agent, definition),
    projectCatalog,
  })
  const designDefinition = registerDesignTool(ctx, async (id, signal, live) => {
    const { designPath } = bindings.describe(id)
    const session = bindings.currentSession(id)
    if (!session || !live()) return { status: 'unavailable', reason: 'binding_changed' }
    try {
      const reply = await session.call('ecad_design_inspect_v1', {}, signal, live)
      const design = reply?.structuredContent?.design
      const filename = designPath.split(/[\\/]/u).pop().toLowerCase()
      if (!live() || reply?.isError || design?.open !== true || typeof design.name !== 'string'
        || ![filename, filename.slice(0, -5)].includes(design.name.toLowerCase())) return { status: 'unavailable', reason: 'mismatch' }
      return { status: 'verified', designPath, designName: design.name }
    } catch {
      return { status: 'unavailable', reason: signal.aborted ? 'aborted' : 'disconnected' }
    }
  }, (_ctx, agent) => checkVerifiedChild(agent), exec => {
    const id = bindingId(exec.agent)
    const session = bindings.currentSession(id)
    return () => !!session && !exec.signal.aborted && bindingId(exec.agent) === id && bindings.currentSession(id) === session
  }, id => bindings.ensure(id))
  registerMcpTools(ctx, { bindings, projectSessionId: agent => {
    const id = projectSessionId(agent)
    if (id && agent.session.header.origin === 'subagent') {
      const project = projectOf(id)
      if (project?.instance.phase !== 'ready' || project.taskPhase === 'closed') return undefined
    }
    return id
  } })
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
    registerBindingPrompt(inner, { bindings, projectSessionId, projectOf: id => projectOf(id) })
  })
  ctx.on('agent/created', ({ agent }) => {
    const id = agent?.session?.id
    agent.ctx?.effect?.(() => () => {
      if (typeof id === 'string' && projectSessionPattern.test(id)) bindings.dispose(id)
    }, 'redpcb: release design bindings with their Agent')
  })
  ctx.inject(['workspaceRegistry', 'sessionPersistence', 'sessions', 'sessionProjections', 'subagents', 'userQuestions', 'workingDirectory', 'sandboxPolicy', 'storageDomain'], async inner => {
    const projectState = await openProjectState(inner, {
      defaultMode: defaultInteractionMode,
      initialMode: id => {
        const controller = inner.agents.get(id)
        const preset = controller && rededaMode(inner, controller.session)
        return preset?.slice('rededa-'.length)
      },
    })
    inner.effect(() => () => projectState.close(), 'redpcb: close durable project-agent state')
    const methods = await registerCapabilities(inner, {
      snapshot: projectSnapshot(undefined, undefined, schematicReader(config.schematicSources ?? [])),
      actions, capabilities, projectState, bindings, config: config.capabilityExecution,
      enableSimulation: config.includeDevelopmentActions === true && config.runnerSimulation === true,
      allowed: agent => hasAutonomousAccess(inner, agent, checkVerifiedChild),
    })
    inner.effect(() => {
      runtime = methods
      return () => { if (runtime === methods) runtime = undefined }
    })
    registerModeSelection(inner, projectState)
    inner.effect(() => {
      authorizeExternal = createEngineerAuthorization(inner, {
        controllerOf: agent => checkVerifiedChild(agent) ? inner.agents.get(agent.session.header.parentSession) : undefined,
        current: (agent, details) => checkVerifiedChild(agent) && bindings.currentSession(agent.id) === details.generation,
        modeOf: parent => projectState.mode(parent.id),
      })
      return () => { authorizeExternal = () => false }
    })
    inner.effect(() => {
      checkAssignedChild = agent => isAssignedProjectChild(inner, projectState, agent)
      checkVerifiedChild = agent => isVerifiedProjectChild(inner, projectState, agent)
      projectOf = id => projectState.project(id)
      designIdOf = id => projectState.designIdOf(id) ?? id
      return () => {
        checkAssignedChild = () => false
        checkVerifiedChild = () => false
        projectOf = () => undefined
        designIdOf = id => id
      }
    })
    inner.inject(['llm'], circuit => {
      const reports = registerCircuitEvidence(circuit, { projectState, bindings, runtime: methods,
        verified: agent => checkVerifiedChild(agent), isAssigned: agent => checkAssignedChild(agent) })
      circuit.effect(() => {
        circuitDefinitionCheck = reports.isDefinition
        return () => { circuitDefinitionCheck = () => false }
      })
    })
    inner.inject(['sessionController'], web => registerProjectPromptRecovery(web, projectState))
    registerProjectTaskLifecycle(inner, projectState)
    const interactionRouter = registerInteractionRouter(inner, {
      projectState,
      isManagedChild: agent => isVerifiedProjectChild(inner, projectState, agent),
    })
    inner.effect(() => {
      interactionDefinitionCheck = interactionRouter.isDefinition
      return () => { if (interactionDefinitionCheck === interactionRouter.isDefinition) interactionDefinitionCheck = () => false }
    })
    const statusTool = registerProjectStatusTool(inner, { projectState, bindings, projectCatalog, capabilityStatus: methods.status })
    inner.effect(() => {
      statusDefinitionCheck = statusTool.isDefinition
      return () => { if (statusDefinitionCheck === statusTool.isDefinition) statusDefinitionCheck = () => false }
    })
    const minLoop = actions.get('pcb-min-loop')
    const timings = minLoop && config.performanceReports === true && process.env.DSH_HOME
      ? registerPerformance(inner, {
        metadata: buildMetadata(actions, capabilities),
        output: createOutput(join(process.env.DSH_HOME, 'performance', 'pcb-min-loop')),
      }) : undefined
    const routes = process.env.DSH_HOME && join(process.env.DSH_HOME, 'rededa-routes')
    registerProjectTool(inner, {
      attach: request => attachProject({ ...request, projectState, timings, locked: methods.locked,
        publishRoute: routes ? route => publishProjectRoute(route, routes) : undefined }),
      minLoop,
    })
    registerProjectInstanceTool(inner, {
      projectState,
      isManagedChild: agent => isAssignedProjectChild(inner, projectState, agent),
      launch: launchRedPcb, timings,
      reserve: reserveProjectWindow,
      awaitBinding: (sessionId, signal) => waitForBinding(bindings, sessionId, signal),
    })
  })
}
