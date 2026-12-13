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
export async function apply(ctx) {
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
  let launched = false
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
    awaitBinding: async () => true,
  })

  let questionNumber = 0
  const isVerifiedChild = agent => isVerifiedProjectChild(ctx, projectState, agent)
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
    bindings: { describe: id => projectState.project(id)?.instance.phase === 'ready'
      ? { status: 'ready', designPath: DESIGN_PATH }
      : undefined },
    projectCatalog: agent => ctx.sessionProjections.snapshot(agent.session, ['subagentCatalog']).values.subagentCatalog,
  })
}
