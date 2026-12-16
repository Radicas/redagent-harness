/** Root-only RedEDA project supervision without task, question, tool-call, or transcript content. */

const nameFor = projectId => `pcb-${projectId.slice(7, 31)}`
const labelFor = projectId => `RedPCB project ${projectId}`
const unavailable = reason => ({ status: 'unavailable', reason })

function isLiveRoot(ctx, agent) {
  const header = agent?.session?.header
  return !!header && ctx.agents.get(agent.id) === agent && agent.session.id === agent.id
    && header.origin === undefined && header.parentSession === undefined
}

function catalogOwnership(project, entries) {
  if (project.ownershipState === 'unverified') return 'unverified'
  const expectedName = nameFor(project.projectId)
  const matches = entries?.filter(entry => entry.name === expectedName) ?? []
  if (matches.length === 0) return 'stale'
  if (matches.length !== 1) return 'conflict'
  const [entry] = matches
  return entry.id === project.childSessionId && entry.mode === 'continuable' && entry.label === labelFor(project.projectId)
    ? 'verified' : 'conflict'
}

function agentLifecycle(ctx, childSessionId) {
  const child = ctx.agents.get(childSessionId)
  return child?.id === childSessionId && child.session?.id === childSessionId ? 'running' : 'inactive'
}

/** Register one status-only supervision tool for exact live controller agents. */
export function registerProjectStatusTool(ctx, { projectState, bindings, projectCatalog, capabilityStatus }) {
  const definition = {
    name: 'rededa_project_status',
    description: 'List operational state for every RedEDA project owned by this controller. The result omits assignment text, questions, tool arguments, and transcripts.',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    output: { schema: { type: 'object' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    presentCall: () => ({ card: 'generic', title: 'Inspect RedEDA projects', rawInput: {} }),
    execute(args, exec) {
      if (!isLiveRoot(ctx, exec.agent)) return unavailable('not_controller')
      if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).length > 0) return unavailable('invalid_request')
      try {
        const entries = projectCatalog(exec.agent) ?? []
        const projects = projectState.list(exec.agent.id).map(project => {
          const binding = bindings.describe(project.childSessionId)
          const capability = capabilityStatus?.(project.childSessionId)
          return {
            designId: projectState.designIdOf(project.childSessionId),
            projectId: project.projectId,
            childSessionId: project.childSessionId,
            agentName: nameFor(project.projectId),
            designPath: project.designPath,
            agentLifecycle: agentLifecycle(ctx, project.childSessionId),
            ownershipState: catalogOwnership(project, entries),
            assignmentState: project.taskPhase,
            instanceState: project.instancePhase,
            bindingState: binding?.status ?? 'unbound',
            waitingForAnswer: project.waitingForAnswer,
            ...(capability ? { capability } : {}),
            ...(project.failureCode === undefined ? {} : { failureCode: project.failureCode }),
            ...(binding?.reason === undefined ? {} : { bindingFailureCode: binding.reason }),
          }
        })
        return { status: 'ok', interactionMode: projectState.mode(exec.agent.id), projects }
      } catch {
        return unavailable('state_unavailable')
      }
    },
  }
  ctx.effect(() => ctx.tools.include({
    get(name, agent) { return name === definition.name && isLiveRoot(ctx, agent) ? definition : undefined },
    getAll(agent) { return isLiveRoot(ctx, agent) ? [definition] : [] },
  }), 'rededa: project supervision status')
  return { isDefinition: (agent, candidate) => candidate === definition && isLiveRoot(ctx, agent) }
}
