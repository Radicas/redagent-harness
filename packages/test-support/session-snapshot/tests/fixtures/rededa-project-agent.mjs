/** Deterministic RedEDA project-agent workflow for keyless Session replay. */

import {
  attachProject,
  isAssignedProjectChild,
  isVerifiedProjectChild,
  registerProjectTaskLifecycle,
} from '../../../../../integrations/redpcb-host/project-agent.js'
import { registerInteractionRouter } from '../../../../../integrations/redpcb-host/interaction-router.js'
import { registerProjectInstanceTool } from '../../../../../integrations/redpcb-host/project-instance-tool.js'
import { registerProjectStatusTool } from '../../../../../integrations/redpcb-host/project-status-tool.js'
import { registerProjectTool } from '../../../../../integrations/redpcb-host/project-tool.js'
import { openProjectState } from '../../../../../integrations/redpcb-host/project-state.js'
import { loadBusinessActions } from '../../../../../integrations/redpcb-host/business-actions.js'
import { createBindings, waitForBinding } from '../../../../../integrations/redpcb-host/binding.js'
import { loadBusinessCapabilities } from '../../../../../integrations/redpcb-host/business-capabilities.js'
import { registerCapabilities } from '../../../../../integrations/redpcb-host/capabilities/index.js'
import { registerMcpTools } from '../../../../../integrations/redpcb-host/mcp-tools.js'
import { projectSnapshot } from '../../../../../integrations/redpcb-host/capabilities/project-snapshot.js'
import { registerCircuitEvidence } from '../../../../../integrations/redpcb-host/circuit-evidence.js'
import { registerSkillCatalog } from '../../../../../integrations/redpcb-host/skill-catalog.js'
import { circuitEditor } from '../../../../../integrations/redpcb-host/tests/circuit-editor.mjs'
import { copperEditor } from '../../../../../integrations/redpcb-host/tests/copper-editor.mjs'

export const name = 'rededa-project-agent-snapshot'
export const inject = [
  'tools',
  'agents',
  'subagents',
  'userQuestions',
  'sessionPersistence',
  'sessions',
  'sessionProjections',
  'workingDirectory',
  'sandboxPolicy',
  'storageDomain',
]

const DESIGN_PATH = 'C:/Boards/relay-demo.rpcb'

function missingFile() {
  const error = new Error(`ENOENT: no such file or directory, lstat '${DESIGN_PATH}'`)
  error.code = 'ENOENT'
  throw error
}

/**
 * Mount production project ownership and routing with only native editor I/O replaced.
 * @param ctx - snapshot profile context.
 */
export async function apply(ctx, config = {}) {
  const projectState = await openProjectState(ctx, {
    defaultMode: 'autonomous',
    now: (() => { let value = 1; return () => value++ })(),
  })
  ctx.effect(() => () => projectState.close(), 'snapshot: close RedEDA project state')
  registerProjectTaskLifecycle(ctx, projectState)

  const workspaceRegistry = {
    archivedSessionIds: [],
    async create(path) {
      return { id: `snapshot-workspace:${path}`, async attachSession() {} }
    },
  }
  const projectContext = {
    agents: ctx.agents,
    sessions: ctx.sessions,
    sessionPersistence: ctx.sessionPersistence,
    workspaceRegistry,
    sessionProjections: ctx.sessionProjections,
    subagents: {
      resolveMaxDepth: (...args) => ctx.subagents.resolveMaxDepth(...args),
      rootOf: (...args) => ctx.subagents.rootOf(...args),
      sendMessage: (...args) => ctx.subagents.sendMessage(...args),
      async startActivation(spec) {
        return await ctx.subagents.startActivation({
          ...spec,
          cwd: ctx.workingDirectory.get(spec.parent.session),
        })
      },
    },
  }

  registerProjectTool(ctx, {
    attach: request => attachProject({ ...request, ctx: projectContext, projectState }),
    minLoop: loadBusinessActions({ includeDevelopment: true }).get('pcb-min-loop'),
  })
  const isVerifiedChild = agent => isVerifiedProjectChild(ctx, projectState, agent)
  if (config.circuitEvidence) registerSkillCatalog(ctx, { actions: loadBusinessActions(), isManagedChild: isVerifiedChild })
  const editor = config.circuitEvidence ? circuitEditor(DESIGN_PATH) : copperEditor(DESIGN_PATH)
  const capabilities = loadBusinessCapabilities()
  const bindings = createBindings({
    adapters: { match: () => editor.adapter }, capabilities,
    directWrites: isVerifiedChild,
    autonomousAccess: id => projectState.mode(projectState.project(id).controllerSessionId) === 'autonomous',
    reserveWrite: (exec, args) => runtime.reserveWrite(exec, args),
  })
  const runtime = await registerCapabilities(ctx, {
    actions: loadBusinessActions(), capabilities, projectState, bindings, allowed: isVerifiedChild,
    enableSimulation: true,
    ...(config.circuitEvidence ? { snapshot: circuitSnapshotTransport() } : {}),
  })
  registerMcpTools(ctx, { bindings, projectSessionId: agent => isVerifiedChild(agent) ? agent.id : undefined })
  if (config.circuitEvidence) registerCircuitEvidence(ctx, {
    projectState, bindings, runtime, verified: isVerifiedChild,
    isAssigned: agent => isAssignedProjectChild(ctx, projectState, agent),
  })
  if (config.circuitEvidence) {
    const reviewed = new WeakSet()
    ctx.on('tools/result', (exec, result) => {
      if (exec.name === 'rededa_submit_circuit_report' && !result.isError && result.value?.status === 'reviewed') {
        reviewed.add(exec.agent)
      }
    })
    ctx.on('llm/stream', async function* (request, next) {
      const agent = request.sessionId && ctx.agents.get(request.sessionId)
      if (agent && reviewed.has(agent)) throw new Error('Reviewed circuit report reached the model provider')
      yield* next()
    })
  }
  let launched = config.circuitEvidence === true
  registerProjectInstanceTool(ctx, {
    projectState,
    isManagedChild: agent => isAssignedProjectChild(ctx, projectState, agent),
    platform: 'win32',
    matchesWorkspace: () => true,
    statPath: async () => ({ isDirectory: () => true }),
    lstatPath: async () => launched ? { isFile: () => true, size: 1 } : missingFile(),
    reserve: async () => async () => {},
    launch: async request => {
      launched = true
      return { status: 'ready', designPath: request.designPath }
    },
    awaitBinding: (id, signal) => waitForBinding(bindings, id, signal, 5000, 1),
  })

  let questionNumber = 0
  ctx.on('user-questions/request', async (request, next) => {
    if (!isVerifiedChild(request.agent)) return await next()
    const [question] = request.questions
    if (question === undefined) return { answers: [] }
    return { answers: [{ id: question.id, selected: ['Use 1 mm'], custom: 'answered in the project Agent' }] }
  })

  registerInteractionRouter(ctx, {
    projectState,
    isManagedChild: isVerifiedChild,
    createQuestionId: () => `rededa-question-${++questionNumber}`,
  })
  registerProjectStatusTool(ctx, {
    projectState,
    bindings,
    capabilityStatus: runtime.status,
    projectCatalog: agent => ctx.sessionProjections.snapshot(agent.session, ['subagentCatalog']).values.subagentCatalog,
  })
}

/** Translate volatile snapshot metadata at the fixture provider without changing the production cache. */
function circuitSnapshotTransport() {
  const native = projectSnapshot()
  const stableId = '00000000-0000-0000-0000-000000000000'
  let nativeId
  const canonical = value => {
    if (Array.isArray(value)) return value.map(canonical)
    if (!value || typeof value !== 'object') return value
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key,
      key === 'snapshotId' ? stableId : ['startedAt', 'capturedAt', 'checkedAt'].includes(key)
        ? '2026-12-18T01:00:00.000Z' : canonical(item)]))
  }
  return { ...native, async query(request, read, context) {
    const translated = request.snapshotId === stableId ? { ...request, snapshotId: nativeId } : request
    const result = await native.query(translated, read, context)
    if (result.snapshotId) nativeId = result.snapshotId
    return canonical(result)
  } }
}
