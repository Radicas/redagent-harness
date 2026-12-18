/** Durable Host state for RedEDA project ownership, interaction routing, and operational status. */
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'

const nonempty = maximum => z.string().trim().min(1).max(maximum)
const identity = nonempty(512)
const projectIdentity = z.string().regex(/^rededa-[a-f0-9]{64}$/u)
const text = nonempty(4000)
const timestamp = z.number().int().nonnegative()

export const rededaInteractionMode = z.enum(['autonomous', 'restricted'])
const taskPhase = z.enum(['assigned', 'working', 'waiting', 'paused', 'interrupted', 'completed', 'failed', 'closed'])
const resumableTaskPhase = z.enum(['assigned', 'working', 'paused', 'interrupted'])

const controllerRecord = z.object({
  mode: rededaInteractionMode,
  updatedAt: timestamp,
}).strict()

const assignmentBrief = z.object({
  action: z.enum(['create', 'open']),
  scenario: z.enum(['pcb-min-loop', 'circuit-evidence']).optional(),
  netlistV3Sha256: z.string().regex(/^[a-f0-9]{64}$/u).optional(),
  originalRequest: text.optional(),
  objective: text.optional(),
  background: text.optional(),
  constraints: text.optional(),
  acceptance: text.optional(),
  unresolvedQuestions: z.array(text).max(20).optional(),
}).strict()

const assignmentIdentity = z.object({
  projectId: projectIdentity,
  childSessionId: projectIdentity,
  controllerSessionId: identity,
  designPath: nonempty(32767),
  workspacePath: nonempty(32767),
  assignment: assignmentBrief,
}).strict()

const ownershipIdentity = assignmentIdentity.omit({ assignment: true })
const launchIdentity = ownershipIdentity.extend({ action: z.enum(['create', 'open']) }).strict()

const healthyInstance = z.object({
  phase: z.enum(['not-started', 'launching', 'binding', 'ready', 'disconnected', 'closing', 'closed']),
}).strict()

const failedInstance = z.object({
  phase: z.enum(['failed', 'unknown']),
  failureCode: nonempty(128),
}).strict()

const instanceState = z.discriminatedUnion('phase', [healthyInstance, failedInstance])

const questionOption = z.object({
  label: nonempty(512),
  description: text.optional(),
}).strict()

const questionAnswer = z.object({
  selected: z.array(nonempty(512)).max(100).default([]),
  custom: text.optional(),
}).strict().refine(answer => answer.selected.length > 0 || answer.custom !== undefined, {
  message: 'a restricted answer must select an option or provide custom text',
})

const restrictedQuestionInput = z.object({
  id: identity,
  question: text,
  detail: text.optional(),
  header: nonempty(512).optional(),
  options: z.array(questionOption).max(100).optional(),
  multiSelect: z.boolean().optional(),
  blockedOn: nonempty(512).optional(),
}).strict()

const restrictedQuestion = restrictedQuestionInput.extend({
  route: z.literal('restricted'),
  childSessionId: identity,
  controllerSessionId: identity,
  resumeTaskPhase: resumableTaskPhase,
  createdAt: timestamp,
  answer: questionAnswer.optional(),
  answeredAt: timestamp.optional(),
}).strict().superRefine((question, ctx) => {
  if ((question.answer === undefined) !== (question.answeredAt === undefined)) {
    ctx.addIssue({ code: 'custom', message: 'answer and answeredAt must appear together' })
  }
})

const projectRecord = assignmentIdentity.extend({
  taskPhase,
  instance: instanceState,
  pendingQuestion: restrictedQuestion.optional(),
  assignedAt: timestamp,
  updatedAt: timestamp,
}).strict().superRefine((project, ctx) => {
  if (project.projectId !== project.childSessionId) {
    ctx.addIssue({ code: 'custom', message: 'projectId and childSessionId must identify the same RedEDA project agent' })
  }
})

/** Versioned non-Session storage. The Host opens this through `ctx.storageDomain`. */
export const rededaProjectStateSpec = {
  name: 'rededa_project_agents',
  version: 1,
  tables: {
    controllers: { valueSchema: controllerRecord },
    projects: { valueSchema: projectRecord },
  },
}

/** Stable internal failure for ownership and state-transition conflicts. */
export class ProjectStateError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'ProjectStateError'
    this.code = code
  }
}

const pathKey = value => value.replaceAll('\\', '/').toLowerCase()

function requireMode(value) {
  const result = rededaInteractionMode.safeParse(value)
  if (!result.success) throw new ProjectStateError('INVALID_MODE', `Unsupported RedEDA interaction mode: ${String(value)}`)
  return result.data
}

function sameDesign(current, next) {
  return pathKey(current.designPath) === pathKey(next.designPath)
    && pathKey(current.workspacePath) === pathKey(next.workspacePath)
}

function sameOwnership(current, next) {
  return current.projectId === next.projectId
    && current.childSessionId === next.childSessionId
    && current.controllerSessionId === next.controllerSessionId
    && sameDesign(current, next)
}

function questionRequest(question) {
  if (question === undefined) return undefined
  const { route: _route, childSessionId: _child, controllerSessionId: _controller,
    resumeTaskPhase: _resume, createdAt: _created, answer: _answer, answeredAt: _answered, ...view } = question
  return view
}

function publicQuestion(question) {
  if (question?.answer === undefined) return undefined
  return { ...questionRequest(question), answer: question.answer }
}

function sameQuestion(current, candidate) {
  const existing = questionRequest(current)
  const { id: _existingId, ...existingBody } = existing
  const { id: _candidateId, ...candidateBody } = candidate
  return isDeepStrictEqual(existingBody, candidateBody)
}

/** Build the project-state API over one open storage domain. */
export function createProjectState(domain, options = {}) {
  const controllers = domain.table('controllers')
  const projects = domain.table('projects')
  const defaultMode = requireMode(options.defaultMode ?? 'autonomous')
  const now = options.now ?? Date.now
  const verifiedProjects = new Set()
  // Only current children can address a design through the execution API.
  const designByChild = new Map()
  const checkRoute = (designId, childId) => {
    const existing = designByChild.get(childId)
    if ((existing !== undefined && existing !== designId)
        || (childId !== designId && projects.get(childId) !== undefined)
        || (designByChild.has(designId) && projects.get(designId) === undefined)) {
      throw new ProjectStateError('OWNERSHIP_CONFLICT', `Ambiguous RedEDA design or child identity: ${childId}`)
    }
  }
  for (const [designId, project] of projects.entries()) {
    projectIdentity.parse(designId)
    checkRoute(designId, project.childSessionId)
    const question = project.pendingQuestion
    if (question && (question.childSessionId !== project.childSessionId || question.controllerSessionId !== project.controllerSessionId)) {
      throw new ProjectStateError('OWNERSHIP_CONFLICT', `RedEDA question does not belong to the assigned child: ${project.childSessionId}`)
    }
    designByChild.set(project.childSessionId, designId)
  }
  const projectOf = childId => {
    const designId = designByChild.get(childId)
    if (designId === undefined) return undefined
    const current = projects.get(designId)
    return current?.childSessionId === childId ? current : undefined
  }
  const updateProject = (childId, change) => projects.update(designByChild.get(childId), change)
  let operationTail = Promise.resolve()
  const enqueue = operation => {
    const result = operationTail.then(operation)
    operationTail = result.then(() => undefined, () => undefined)
    return result
  }
  const time = () => {
    const value = now()
    if (!Number.isInteger(value) || value < 0) throw new ProjectStateError('INVALID_TIME', 'RedEDA state clock must return a non-negative integer')
    return value
  }
  const requireProject = projectId => {
    const project = projectOf(projectId)
    if (project === undefined) throw new ProjectStateError('PROJECT_NOT_FOUND', `Unknown RedEDA project: ${projectId}`)
    return project
  }
  const requireOperableProject = projectId => {
    const project = requireProject(projectId)
    if (!verifiedProjects.has(projectId)) {
      throw new ProjectStateError('OWNERSHIP_UNVERIFIED', `RedEDA project ${projectId} must be identity-verified after restore`)
    }
    return project
  }

  const statusOf = project => ({
    projectId: project.projectId,
    childSessionId: project.childSessionId,
    controllerSessionId: project.controllerSessionId,
    designPath: project.designPath,
    ownershipState: verifiedProjects.has(project.projectId) ? 'verified' : 'unverified',
    taskPhase: project.taskPhase,
    instancePhase: project.instance.phase,
    waitingForAnswer: project.pendingQuestion !== undefined && project.pendingQuestion.answer === undefined,
    ...(project.instance.failureCode === undefined ? {} : { failureCode: project.instance.failureCode }),
  })

  return {
    mode(controllerSessionId) {
      identity.parse(controllerSessionId)
      return controllers.get(controllerSessionId)?.mode ?? options.initialMode?.(controllerSessionId) ?? defaultMode
    },

    async setMode(controllerSessionId, mode) {
      identity.parse(controllerSessionId)
      const resolved = requireMode(mode)
      return await enqueue(async () => {
        await controllers.put(controllerSessionId, { mode: resolved, updatedAt: time() })
        return resolved
      })
    },

    project(projectId) {
      identity.parse(projectId)
      return projectOf(projectId)
    },

    design(designId) {
      return projects.get(projectIdentity.parse(designId))
    },

    designIdOf(childId) {
      identity.parse(childId)
      return designByChild.get(childId)
    },

    isOwnershipVerified(projectId) {
      projectIdentity.parse(projectId)
      return projectOf(projectId) !== undefined && verifiedProjects.has(projectId)
    },

    /** Without routing, retain the existing owner. Routed opens claim only idle designs. */
    async assign(input, routing) {
      const assignment = assignmentIdentity.parse(input)
      const routedId = routing === undefined ? undefined : projectIdentity.parse(routing.designId)
      if (assignment.projectId !== assignment.childSessionId) {
        throw new ProjectStateError('INVALID_OWNERSHIP', 'RedEDA projectId and childSessionId must match')
      }
      return await enqueue(async () => {
        const childId = assignment.childSessionId
        const designId = routedId ?? designByChild.get(childId) ?? childId
        checkRoute(designId, childId)
        const current = projects.get(designId)
        const switching = current !== undefined && current.controllerSessionId !== assignment.controllerSessionId
        if (current === undefined) {
          const path = pathKey(assignment.designPath)
          for (const [, project] of projects.entries()) {
            if (pathKey(project.designPath) === path) {
              throw new ProjectStateError('OWNERSHIP_CONFLICT', `RedEDA design already has a different key: ${designId}`)
            }
          }
        } else if (!sameOwnership(current, assignment)) {
          if (!routing || !switching || current.childSessionId === childId || !sameDesign(current, assignment)
              || assignment.assignment.action !== 'open') {
            throw new ProjectStateError('OWNERSHIP_CONFLICT', `RedEDA project ${childId} already has another owner or design identity`)
          }
        }
        if (current?.pendingQuestion !== undefined) {
          throw new ProjectStateError('QUESTION_PENDING', `RedEDA project ${assignment.projectId} still has a restricted question`)
        }
        if (current?.taskPhase === 'closed' || (!routing && ['closing', 'closed'].includes(current?.instance.phase))) {
          throw new ProjectStateError('PROJECT_CLOSED', `RedEDA project ${assignment.projectId} is closed`)
        }
        if (['launching', 'binding', 'closing'].includes(current?.instance.phase)) {
          throw new ProjectStateError('PROJECT_BUSY', `RedEDA project ${assignment.projectId} is changing instance state`)
        }
        if (routing && current) {
          if (current.instance.phase === 'unknown') {
            throw new ProjectStateError('OUTCOME_UNKNOWN', `RedEDA design ${designId} has an unknown native outcome`)
          }
          if (assignment.assignment.action !== 'open') {
            throw new ProjectStateError('ALREADY_EXISTS', `RedEDA design ${designId} already exists`)
          }
          if (!['completed', 'failed'].includes(current.taskPhase) || routing.canSwitch() !== true) {
            throw new ProjectStateError('PROJECT_BUSY', `RedEDA design ${designId} is still in use`)
          }
        }
        const updatedAt = time()
        const next = current === undefined || routing !== undefined
          ? { ...assignment, taskPhase: 'assigned', instance: { phase: 'not-started' }, assignedAt: updatedAt, updatedAt }
          : { ...current, assignment: assignment.assignment, taskPhase: 'assigned', updatedAt }
        projectRecord.parse(next)
        // A cold child may wake while storage is committing the new address.
        if (switching) designByChild.delete(current.childSessionId)
        try {
          await projects.put(designId, next)
        } catch (error) {
          if (switching) designByChild.set(current.childSessionId, designId)
          throw error
        }
        if (switching) {
          verifiedProjects.delete(current.childSessionId)
        }
        designByChild.set(childId, designId)
        verifiedProjects.add(childId)
        return next
      })
    },

    verifyOwnership(input) {
      const candidate = ownershipIdentity.parse(input)
      if (candidate.projectId !== candidate.childSessionId) return false
      const current = projectOf(candidate.projectId)
      if (current === undefined || !sameOwnership(current, candidate)) return false
      verifiedProjects.add(candidate.projectId)
      return true
    },

    async setTaskPhase(projectId, phase) {
      taskPhase.parse(phase)
      return await enqueue(async () => {
        const current = requireOperableProject(projectId)
        if (phase === 'waiting' && (current.pendingQuestion === undefined || current.pendingQuestion.answer !== undefined)) {
          throw new ProjectStateError('NO_PENDING_QUESTION', `RedEDA project ${projectId} has no unanswered restricted question`)
        }
        if (current.pendingQuestion !== undefined && current.pendingQuestion.answer === undefined && phase !== 'waiting') {
          throw new ProjectStateError('QUESTION_PENDING', `RedEDA project ${projectId} is waiting for a restricted answer`)
        }
        return await updateProject(projectId, project => ({ ...project, taskPhase: phase, updatedAt: time() }))
      })
    },

    async setInstance(projectId, instance) {
      instanceState.parse(instance)
      return await enqueue(async () => {
        requireOperableProject(projectId)
        return await updateProject(projectId, project => ({ ...project, instance, updatedAt: time() }))
      })
    },

    async beginLaunch(input) {
      const candidate = launchIdentity.parse(input)
      return await enqueue(async () => {
        const current = requireOperableProject(candidate.projectId)
        if (!sameOwnership(current, candidate) || current.assignment.action !== candidate.action) return false
        if (current.pendingQuestion !== undefined) {
          throw new ProjectStateError('QUESTION_PENDING', `RedEDA project ${candidate.projectId} is waiting for a restricted answer`)
        }
        if (current.taskPhase === 'closed' || ['closing', 'closed'].includes(current.instance.phase)) {
          throw new ProjectStateError('PROJECT_CLOSED', `RedEDA project ${candidate.projectId} is closed`)
        }
        if (current.instance.phase === 'unknown') {
          throw new ProjectStateError('OUTCOME_UNKNOWN', `RedEDA project ${candidate.projectId} has an unknown native outcome`)
        }
        if (['launching', 'binding'].includes(current.instance.phase)) {
          throw new ProjectStateError('PROJECT_BUSY', `RedEDA project ${candidate.projectId} is changing instance state`)
        }
        if (!['not-started', 'failed', 'disconnected'].includes(current.instance.phase)) {
          throw new ProjectStateError('INSTANCE_ALREADY_ACTIVE', `RedEDA project ${candidate.projectId} already has an active instance`)
        }
        const updatedAt = time()
        await updateProject(candidate.projectId, project => ({
          ...project,
          taskPhase: 'working',
          instance: { phase: 'launching' },
          updatedAt,
        }))
        return true
      })
    },

    status(projectId) {
      return statusOf(requireProject(projectId))
    },

    list(controllerSessionId) {
      identity.parse(controllerSessionId)
      return [...projects.entries()]
        .map(([, project]) => project)
        .filter(project => project.controllerSessionId === controllerSessionId)
        .map(statusOf)
    },

    async requestRestrictedQuestion(projectId, input) {
      const request = restrictedQuestionInput.parse(input)
      return await enqueue(async () => {
        const current = requireOperableProject(projectId)
        if (current.pendingQuestion !== undefined) {
          if (sameQuestion(current.pendingQuestion, request)) return questionRequest(current.pendingQuestion)
          throw new ProjectStateError('QUESTION_PENDING', `RedEDA project ${projectId} already has a restricted question`)
        }
        if (!resumableTaskPhase.safeParse(current.taskPhase).success) {
          throw new ProjectStateError('TASK_NOT_QUESTIONABLE', `RedEDA project ${projectId} cannot ask from task phase ${current.taskPhase}`)
        }
        const createdAt = time()
        const pendingQuestion = {
          ...request,
          route: 'restricted',
          childSessionId: current.childSessionId,
          controllerSessionId: current.controllerSessionId,
          resumeTaskPhase: current.taskPhase,
          createdAt,
        }
        restrictedQuestion.parse(pendingQuestion)
        await updateProject(projectId, project => ({ ...project, taskPhase: 'waiting', pendingQuestion, updatedAt: createdAt }))
        return request
      })
    },

    async answerRestrictedQuestion(input) {
      const projectId = identity.parse(input?.projectId)
      const controllerSessionId = identity.parse(input?.controllerSessionId)
      const questionId = identity.parse(input?.questionId)
      const answer = questionAnswer.parse(input?.answer)
      return await enqueue(async () => {
        const current = requireOperableProject(projectId)
        const pending = current.pendingQuestion
        if (current.controllerSessionId !== controllerSessionId || pending?.id !== questionId) return false
        if (pending.answer !== undefined) return isDeepStrictEqual(pending.answer, answer)
        const answeredAt = time()
        await updateProject(projectId, project => ({
          ...project,
          taskPhase: pending.resumeTaskPhase,
          pendingQuestion: { ...pending, answer, answeredAt },
          updatedAt: answeredAt,
        }))
        return true
      })
    },

    answeredRestrictedQuestion(projectId) {
      return publicQuestion(requireOperableProject(projectId).pendingQuestion)
    },

    async completeRestrictedQuestion(projectId, questionId) {
      identity.parse(questionId)
      return await enqueue(async () => {
        const current = requireOperableProject(projectId)
        if (current.pendingQuestion?.id !== questionId || current.pendingQuestion.answer === undefined) return false
        await updateProject(projectId, project => {
          const { pendingQuestion: _completed, ...rest } = project
          return { ...rest, updatedAt: time() }
        })
        return true
      })
    },

    async close() {
      await operationTail
      verifiedProjects.clear()
      await domain.close()
    },
  }
}

/** Open the RedEDA host state through the profile's durable storage domain. */
export async function openProjectState(ctx, options = {}) {
  const domain = await ctx.storageDomain.open(rededaProjectStateSpec)
  try {
    return createProjectState(domain, options)
  } catch (error) {
    await domain.close()
    throw error
  }
}
