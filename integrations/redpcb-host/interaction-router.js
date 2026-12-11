/** Route project-child questions either to its own UI or through the owning controller. */
import { randomUUID } from 'node:crypto'
import { z } from 'zod'

const text = maximum => z.string().min(1).max(maximum).refine(value => value.trim().length > 0, 'text must not be blank')
const option = z.object({ label: text(512), description: text(4000).optional() }).strict()
const questionInput = z.object({
  question: text(4000),
  detail: text(4000).optional(),
  header: text(512).optional(),
  options: z.array(option).max(100).optional(),
  multiSelect: z.boolean().optional(),
  blockedOn: text(512).optional(),
}).strict()
const answerInput = z.object({
  projectId: z.string().regex(/^rededa-[a-f0-9]{64}$/u),
  questionId: text(512),
  selected: z.array(text(512)).max(100).default([]),
  custom: text(4000).optional(),
}).strict().refine(value => value.selected.length > 0 || value.custom !== undefined, {
  message: 'an answer must select an option or provide custom text',
})
const modeInput = z.object({ mode: z.enum(['autonomous', 'restricted']) }).strict()
const unavailable = (reason, details = {}) => ({ status: 'unavailable', reason, ...details })
const output = { schema: { type: 'object' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] }
const questionParameters = {
  type: 'object',
  additionalProperties: false,
  required: ['question'],
  properties: {
    question: { type: 'string', description: 'Exact question for the user.' },
    detail: { type: 'string', description: 'Optional supporting detail.' },
    header: { type: 'string', description: 'Optional short heading.' },
    options: { type: 'array', maxItems: 100, items: { type: 'object', additionalProperties: false, required: ['label'], properties: {
      label: { type: 'string' }, description: { type: 'string' },
    } } },
    multiSelect: { type: 'boolean' },
    blockedOn: { type: 'string', description: 'Work that cannot continue until the user answers.' },
  },
}

function isLiveRoot(ctx, agent) {
  const header = agent?.session?.header
  return !!header && ctx.agents.get(agent.id) === agent && agent.session.id === agent.id
    && header.origin === undefined && header.parentSession === undefined
}

function userQuestion(id, question) {
  const { blockedOn: _blockedOn, ...item } = question
  return { id, ...item }
}

function projectOf(projectState, child) {
  const project = projectState.project(child.id)
  return project?.projectId === child.id && project.childSessionId === child.id ? project : undefined
}

function failureReason(error) {
  return ({ QUESTION_PENDING: 'question_pending', OWNERSHIP_UNVERIFIED: 'ownership_unverified',
    TASK_NOT_QUESTIONABLE: 'task_not_questionable', PROJECT_NOT_FOUND: 'project_not_found' })[error?.code] ?? 'interaction_unavailable'
}

/** Register controller-only mode/answer tools and one child-only question tool. */
export function registerInteractionRouter(ctx, { projectState, isManagedChild, createQuestionId = randomUUID }) {
  const askDefinition = {
    name: 'rededa_ask_user',
    description: 'Ask one project question through the configured RedEDA interaction mode. Autonomous mode asks here; restricted mode returns pending after relaying to the owning controller.',
    parameters: questionParameters,
    output,
    presentCall: args => ({ card: 'generic', title: 'Ask project question', rawInput: args }),
    async execute(args, exec) {
      if (!isManagedChild(exec.agent)) return unavailable('not_project_agent')
      const parsed = questionInput.safeParse(args)
      if (!parsed.success) return unavailable('invalid_request')
      const project = projectOf(projectState, exec.agent)
      if (project === undefined) return unavailable('project_not_found')
      const generatedId = text(512).safeParse(createQuestionId())
      if (!generatedId.success) return unavailable('question_id_unavailable')
      const questionId = generatedId.data
      const mode = projectState.mode(project.controllerSessionId)
      if (mode === 'autonomous') {
        try {
          const response = await ctx.userQuestions.ask({
            agent: exec.agent,
            signal: exec.signal,
            questions: [userQuestion(questionId, parsed.data)],
          })
          const answer = response.answers.find(item => item.id === questionId)
          return answer === undefined
            ? unavailable('answer_unavailable')
            : { status: 'answered', route: 'autonomous', questionId,
                answer: { selected: [...answer.selected], ...(answer.custom === undefined ? {} : { custom: answer.custom }) } }
        } catch (error) {
          return unavailable(exec.signal?.aborted ? 'question_cancelled' : 'question_unavailable',
            error?.code === undefined ? {} : { failureCode: error.code })
        }
      }
      const controller = ctx.agents.get(project.controllerSessionId)
      if (!isLiveRoot(ctx, controller)) return unavailable('controller_unavailable')
      let pending
      try {
        pending = await projectState.requestRestrictedQuestion(project.projectId, { id: questionId, ...parsed.data })
      } catch (error) {
        return unavailable(failureReason(error))
      }
      const answered = projectState.answeredRestrictedQuestion(project.projectId)
      if (answered?.id === pending.id) {
        try {
          if (!await projectState.completeRestrictedQuestion(project.projectId, pending.id)) {
            return unavailable('state_completion_failed', { projectId: project.projectId, questionId: pending.id, outcome: 'answered' })
          }
        } catch {
          return unavailable('state_completion_failed', { projectId: project.projectId, questionId: pending.id, outcome: 'answered' })
        }
        return { status: 'answered', route: 'restricted', questionId: pending.id, answer: answered.answer }
      }
      const { id: pendingId, ...pendingQuestion } = pending
      const relay = {
        kind: 'rededa_restricted_question',
        projectId: project.projectId,
        childSessionId: project.childSessionId,
        questionId: pendingId,
        question: pendingQuestion,
      }
      try {
        await ctx.subagents.sendMessage(exec.agent, controller.id, [{ type: 'text', text: JSON.stringify(relay) }], { signal: exec.signal })
      } catch {
        return unavailable('controller_relay_failed', { projectId: project.projectId, questionId: pendingId, outcome: 'unknown' })
      }
      return { status: 'pending', route: 'restricted', projectId: project.projectId, questionId: pendingId,
        controllerSessionId: project.controllerSessionId }
    },
  }

  const modeDefinition = {
    name: 'rededa_set_interaction_mode',
    description: 'Set whether later RedEDA project questions ask in the child or relay through this controller.',
    parameters: { type: 'object', additionalProperties: false, required: ['mode'], properties: {
      mode: { type: 'string', enum: ['autonomous', 'restricted'] },
    } },
    output,
    presentCall: args => ({ card: 'generic', title: 'Set RedEDA interaction mode', rawInput: args }),
    async execute(args, exec) {
      if (!isLiveRoot(ctx, exec.agent)) return unavailable('not_controller')
      const parsed = modeInput.safeParse(args)
      if (!parsed.success) return unavailable('invalid_request')
      try {
        const mode = await projectState.setMode(exec.agent.id, parsed.data.mode)
        return { status: 'ok', mode }
      } catch {
        return unavailable('state_unavailable')
      }
    },
  }

  const answerDefinition = {
    name: 'rededa_answer_question',
    description: 'Return the user answer for one pending restricted RedEDA question to its exact project child.',
    parameters: { type: 'object', additionalProperties: false, required: ['projectId', 'questionId'], anyOf: [
      { required: ['selected'] }, { required: ['custom'] },
    ], properties: {
      projectId: { type: 'string' },
      questionId: { type: 'string' },
      selected: { type: 'array', maxItems: 100, items: { type: 'string' } },
      custom: { type: 'string' },
    } },
    output,
    presentCall: args => ({ card: 'generic', title: 'Answer project question', rawInput: args }),
    async execute(args, exec) {
      if (!isLiveRoot(ctx, exec.agent)) return unavailable('not_controller')
      const parsed = answerInput.safeParse(args)
      if (!parsed.success) return unavailable('invalid_request')
      const project = projectState.project(parsed.data.projectId)
      if (project?.controllerSessionId !== exec.agent.id || project.childSessionId !== parsed.data.projectId) return unavailable('not_owner')
      const answer = { selected: [...parsed.data.selected], ...(parsed.data.custom === undefined ? {} : { custom: parsed.data.custom }) }
      let accepted
      try {
        accepted = await projectState.answerRestrictedQuestion({
          projectId: project.projectId,
          controllerSessionId: exec.agent.id,
          questionId: parsed.data.questionId,
          answer,
        })
      } catch {
        return unavailable('state_unavailable')
      }
      if (!accepted) return unavailable('question_not_pending')
      let messageId
      try {
        messageId = await ctx.subagents.sendMessage(exec.agent, project.childSessionId, [{ type: 'text', text: JSON.stringify({
          kind: 'rededa_restricted_answer', projectId: project.projectId, questionId: parsed.data.questionId, answer,
        }) }], { signal: exec.signal })
      } catch {
        return unavailable('answer_delivery_failed', { projectId: project.projectId, questionId: parsed.data.questionId, outcome: 'unknown' })
      }
      try {
        if (!await projectState.completeRestrictedQuestion(project.projectId, parsed.data.questionId)) {
          return unavailable('state_completion_failed', { projectId: project.projectId, questionId: parsed.data.questionId, outcome: 'delivered', messageId })
        }
      } catch {
        return unavailable('state_completion_failed', { projectId: project.projectId, questionId: parsed.data.questionId, outcome: 'delivered', messageId })
      }
      return { status: 'delivered', projectId: project.projectId, questionId: parsed.data.questionId,
        childSessionId: project.childSessionId, messageId }
    },
  }

  const definitions = new Set([askDefinition, modeDefinition, answerDefinition])
  ctx.effect(() => ctx.tools.include({
    get(name, agent) {
      if (isManagedChild(agent)) return name === askDefinition.name ? askDefinition : undefined
      if (!isLiveRoot(ctx, agent)) return undefined
      if (name === modeDefinition.name) return modeDefinition
      if (name === answerDefinition.name) return answerDefinition
      return undefined
    },
    getAll(agent) {
      if (isManagedChild(agent)) return [askDefinition]
      return isLiveRoot(ctx, agent) ? [modeDefinition, answerDefinition] : []
    },
  }), 'rededa: project interaction routing')
  return { isDefinition: (agent, definition) => definitions.has(definition)
    && (isManagedChild(agent) ? definition === askDefinition : isLiveRoot(ctx, agent) && definition !== askDefinition) }
}
