import assert from 'node:assert/strict'
import test from 'node:test'
import { registerInteractionRouter } from '../interaction-router.js'

const projectId = `rededa-${'a'.repeat(64)}`

function agent(id, header = {}) {
  return { id, session: { id, header } }
}

function mount(initialMode = 'autonomous') {
  const controller = agent('controller')
  const otherController = agent('other-controller')
  const child = agent(projectId, { origin: 'subagent', parentSession: controller.id })
  const agents = new Map([[controller.id, controller], [otherController.id, otherController], [child.id, child]])
  const asks = []
  const messages = []
  const requested = []
  const answers = []
  const completed = []
  let provider
  let mode = initialMode
  let pending
  let nextId = 0
  const projectState = {
    mode: id => {
      assert.equal(id, controller.id)
      return mode
    },
    async setMode(id, value) {
      assert.equal(id, controller.id)
      mode = value
      return value
    },
    project: id => id === child.id ? { projectId: child.id, childSessionId: child.id, controllerSessionId: controller.id } : undefined,
    async requestRestrictedQuestion(id, question) {
      assert.equal(id, child.id)
      requested.push(structuredClone(question))
      pending = { ...structuredClone(question), childSessionId: child.id, controllerSessionId: controller.id }
      return question
    },
    async answerRestrictedQuestion(input) {
      answers.push(structuredClone(input))
      if (input.projectId !== child.id || input.controllerSessionId !== controller.id
        || input.questionId !== pending?.id || pending.answer !== undefined) return false
      pending.answer = structuredClone(input.answer)
      return true
    },
    answeredRestrictedQuestion: id => id === child.id && pending?.answer !== undefined
      ? { id: pending.id, question: pending.question, answer: structuredClone(pending.answer) }
      : undefined,
    async completeRestrictedQuestion(id, questionId) {
      completed.push({ id, questionId })
      if (id !== child.id || pending?.id !== questionId || pending.answer === undefined) return false
      pending = undefined
      return true
    },
  }
  const ctx = {
    agents,
    userQuestions: {
      async ask(request) {
        asks.push(request)
        return { answers: [{ id: request.questions[0].id, selected: ['Use 1 mm'], custom: 'confirmed' }] }
      },
    },
    subagents: {
      async sendMessage(sender, targetId, content, options) {
        messages.push({ sender, targetId, content: structuredClone(content), signal: options.signal })
        return `message-${messages.length}`
      },
    },
    tools: { include: value => { provider = value; return () => { provider = undefined } } },
    effect: apply => apply(),
  }
  const router = registerInteractionRouter(ctx, {
    projectState,
    isManagedChild: value => value === child,
    createQuestionId: () => `question-${++nextId}`,
  })
  return { provider, router, controller, otherController, child, asks, messages, requested, answers, completed, get mode() { return mode } }
}

const question = {
  question: 'Which clearance should I use?',
  detail: 'The rule is missing from the assignment.',
  header: 'Clearance',
  options: [
    { label: 'Use 1 mm', description: 'Keep the current mechanical margin.' },
    { label: 'Use 0.5 mm', description: 'Allow denser placement.' },
  ],
  multiSelect: false,
  blockedOn: 'Routing cannot continue without this value.',
}

test('autonomous questions use the child answerer and never message the controller', async () => {
  const fixture = mount('autonomous')
  const tool = fixture.provider.get('rededa_ask_user', fixture.child)
  const signal = new AbortController().signal
  const result = await tool.execute(question, { agent: fixture.child, signal })
  assert.deepEqual(result, {
    status: 'answered',
    route: 'autonomous',
    questionId: 'question-1',
    answer: { selected: ['Use 1 mm'], custom: 'confirmed' },
  })
  assert.equal(fixture.asks.length, 1)
  assert.equal(fixture.asks[0].agent, fixture.child)
  assert.equal(fixture.asks[0].signal, signal)
  const { blockedOn: _blockedOn, ...visibleQuestion } = question
  assert.deepEqual(fixture.asks[0].questions, [{ id: 'question-1', ...visibleQuestion }])
  assert.equal(fixture.messages.length, 0)
  assert.equal(fixture.requested.length, 0)
})

test('restricted questions persist one id and relay the exact payload to the owning controller', async () => {
  const fixture = mount('restricted')
  const signal = new AbortController().signal
  const result = await fixture.provider.get('rededa_ask_user', fixture.child).execute(question, { agent: fixture.child, signal })
  assert.deepEqual(result, {
    status: 'pending',
    route: 'restricted',
    projectId,
    questionId: 'question-1',
    controllerSessionId: fixture.controller.id,
  })
  assert.equal(fixture.asks.length, 0)
  assert.deepEqual(fixture.requested, [{ id: 'question-1', ...question }])
  assert.equal(fixture.messages.length, 1)
  assert.equal(fixture.messages[0].sender, fixture.child)
  assert.equal(fixture.messages[0].targetId, fixture.controller.id)
  assert.equal(fixture.messages[0].signal, signal)
  assert.deepEqual(JSON.parse(fixture.messages[0].content[0].text), {
    kind: 'rededa_restricted_question',
    projectId,
    childSessionId: projectId,
    questionId: 'question-1',
    question,
  })
})

test('only the owning controller can answer the matching question and delivery returns to the same child', async () => {
  const fixture = mount('restricted')
  await fixture.provider.get('rededa_ask_user', fixture.child).execute(question, { agent: fixture.child, signal: new AbortController().signal })
  const otherTool = fixture.provider.get('rededa_answer_question', fixture.otherController)
  assert.equal((await otherTool.execute({ projectId, questionId: 'question-1', selected: ['Use 1 mm'] }, { agent: fixture.otherController })).reason, 'not_owner')
  const answerTool = fixture.provider.get('rededa_answer_question', fixture.controller)
  assert.equal((await answerTool.execute({ projectId, questionId: 'wrong', selected: ['Use 1 mm'] }, { agent: fixture.controller })).reason, 'question_not_pending')
  const signal = new AbortController().signal
  const result = await answerTool.execute({ projectId, questionId: 'question-1', selected: ['Use 1 mm'], custom: 'confirmed' }, { agent: fixture.controller, signal })
  assert.deepEqual(result, { status: 'delivered', projectId, questionId: 'question-1', childSessionId: projectId, messageId: 'message-2' })
  assert.deepEqual(fixture.answers.at(-1), {
    projectId,
    controllerSessionId: fixture.controller.id,
    questionId: 'question-1',
    answer: { selected: ['Use 1 mm'], custom: 'confirmed' },
  })
  assert.equal(fixture.messages.at(-1).sender, fixture.controller)
  assert.equal(fixture.messages.at(-1).targetId, fixture.child.id)
  assert.equal(fixture.messages.at(-1).signal, signal)
  assert.deepEqual(JSON.parse(fixture.messages.at(-1).content[0].text), {
    kind: 'rededa_restricted_answer',
    projectId,
    questionId: 'question-1',
    answer: { selected: ['Use 1 mm'], custom: 'confirmed' },
  })
  assert.deepEqual(fixture.completed, [{ id: projectId, questionId: 'question-1' }])
})

test('mode changes affect later questions without changing the child tool set', async () => {
  const fixture = mount('restricted')
  const before = fixture.provider.getAll(fixture.child).map(tool => tool.name)
  await fixture.provider.get('rededa_ask_user', fixture.child).execute(question, { agent: fixture.child, signal: new AbortController().signal })
  const modeResult = await fixture.provider.get('rededa_set_interaction_mode', fixture.controller)
    .execute({ mode: 'autonomous' }, { agent: fixture.controller })
  assert.deepEqual(modeResult, { status: 'ok', mode: 'autonomous' })
  assert.equal(fixture.mode, 'autonomous')
  await fixture.provider.get('rededa_answer_question', fixture.controller)
    .execute({ projectId, questionId: 'question-1', selected: ['Use 1 mm'] }, { agent: fixture.controller, signal: new AbortController().signal })
  const result = await fixture.provider.get('rededa_ask_user', fixture.child).execute(question, { agent: fixture.child, signal: new AbortController().signal })
  assert.equal(result.route, 'autonomous')
  assert.equal(fixture.asks.length, 1)
  assert.equal(fixture.requested.length, 1)
  assert.deepEqual(fixture.provider.getAll(fixture.child).map(tool => tool.name), before)
  assert.deepEqual(before, ['rededa_ask_user'])
  assert.deepEqual(fixture.provider.getAll(fixture.controller).map(tool => tool.name), ['rededa_set_interaction_mode', 'rededa_answer_question'])
})
