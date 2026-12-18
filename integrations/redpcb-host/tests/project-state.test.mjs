import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import {
  ProjectStateError,
  createProjectState,
  openProjectState,
  rededaProjectStateSpec,
} from '../project-state.js'

const resolve = createRequire(new URL('../../../packages/storage/storage-domain/package.json', import.meta.url)).resolve
const load = name => import(pathToFileURL(resolve(name)).href)
const { Context } = await load('@deepseek-ai/cordis')
const { DomainFacility } = await load('@deepseek-ai/dsh-storage-domain')

function persistentBackend(pool = { media: new Map(), versions: new Map() }) {
  const openUnits = new Set()
  return { pool, backend: { close: async () => {}, kv: { open: async descriptor => {
    if (openUnits.has(descriptor.name)) throw new Error(`unit ${descriptor.name} is already open`)
    const stamped = pool.versions.get(descriptor.name)
    if (stamped !== undefined && stamped !== descriptor.version && !descriptor.compatibleVersions?.includes(stamped)) {
      throw new Error(`version mismatch: stored ${stamped}, requested ${descriptor.version}`)
    }
    pool.versions.set(descriptor.name, descriptor.version)
    let medium = pool.media.get(descriptor.name)
    if (medium === undefined) {
      medium = { tables: new Map(), global: null }
      pool.media.set(descriptor.name, medium)
    }
    openUnits.add(descriptor.name)
    let closed = false
    const requireOpen = () => { if (closed) throw new Error('unit closed') }
    return {
      async loadAll() {
        requireOpen()
        const tables = {}
        for (const table of descriptor.tables) tables[table] = Object.fromEntries(medium.tables.get(table) ?? [])
        return { tables, global: medium.global }
      },
      async putRecord(table, key, value) {
        requireOpen()
        const records = medium.tables.get(table) ?? new Map()
        records.set(key, structuredClone(value))
        medium.tables.set(table, records)
      },
      async deleteRecord(table, key) { requireOpen(); medium.tables.get(table)?.delete(key) },
      async deleteRecords(table, keys) { requireOpen(); for (const key of new Set(keys)) medium.tables.get(table)?.delete(key) },
      async setGlobal(value) { requireOpen(); medium.global = structuredClone(value) },
      async close() { if (!closed) { closed = true; openUnits.delete(descriptor.name) } },
    }
  } } } }
}

function storageContext(backend) {
  const ctx = new Context()
  ctx.provide('storage', { backend: { get: name => {
    assert.equal(name, 'fixture')
    return backend
  } } })
  return { ctx, facility: new DomainFacility(ctx, { backend: 'fixture' }) }
}

function memoryDomain(medium = { controllers: new Map(), projects: new Map() }, options = {}) {
  const table = name => ({
    get: key => medium[name].get(key),
    entries: () => new Map(medium[name]).entries(),
    keys: () => new Map(medium[name]).keys(),
    get size() { return medium[name].size },
    async put(key, value) {
      await options.beforePut?.(name, key)
      medium[name].set(key, structuredClone(value))
    },
    async delete(key) { return medium[name].delete(key) },
    async deleteMany(keys) {
      let count = 0
      for (const key of new Set(keys)) if (medium[name].delete(key)) count += 1
      return count
    },
    async update(key, change) {
      if (!medium[name].has(key)) throw new Error(`missing ${name} record ${key}`)
      const next = change(structuredClone(medium[name].get(key)))
      medium[name].set(key, structuredClone(next))
      return structuredClone(next)
    },
  })
  return { medium, domain: { table, close: async () => {} } }
}

const assignment = {
  projectId: `rededa-${'a'.repeat(64)}`,
  childSessionId: `rededa-${'a'.repeat(64)}`,
  controllerSessionId: 'controller-one',
  designPath: 'C:/Boards/power.rpcb',
  workspacePath: 'C:/Boards',
  assignment: {
    action: 'open',
    objective: 'Check the power tree and save the verified design.',
    background: 'Use the existing component placement.',
    acceptance: 'The verified design remains open and saved.',
  },
}

const routing = { designId: assignment.projectId, canSwitch: () => true }
const secondId = `rededa-${'b'.repeat(64)}`
const second = { ...assignment, projectId: secondId, childSessionId: secondId, controllerSessionId: 'controller-two' }

test('a routed child survives restore under the design key without granting access to the old child', async () => {
  const { domain, medium } = memoryDomain()
  const state = createProjectState(domain)
  await state.assign(assignment)
  await state.setTaskPhase(assignment.projectId, 'completed')
  await state.setInstance(assignment.projectId, { phase: 'ready' })
  const switched = await state.assign(second, routing)
  assert.deepEqual([...medium.projects.keys()], [routing.designId])
  assert.equal(switched.instance.phase, 'not-started')
  assert.deepEqual(state.list(assignment.controllerSessionId), [])
  assert.equal(state.isOwnershipVerified(assignment.projectId), false)
  await state.close()

  const reopened = createProjectState(memoryDomain(medium).domain)
  assert.deepEqual(reopened.design(routing.designId), switched)
  assert.deepEqual(reopened.project(secondId), switched)
  assert.equal(reopened.designIdOf(secondId), routing.designId)
  assert.equal(reopened.project(routing.designId), undefined)
  assert.equal(reopened.designIdOf(routing.designId), undefined)
  assert.equal(reopened.status(secondId).ownershipState, 'unverified')
  const { assignment: brief, ...owner } = second
  assert.equal(reopened.verifyOwnership({ ...owner, projectId: routing.designId, childSessionId: routing.designId }), false)
  assert.equal(reopened.verifyOwnership(owner), true)
  assert.equal(await reopened.beginLaunch({ ...owner, action: brief.action }), true)
  await assert.rejects(reopened.beginLaunch({ ...owner, action: brief.action }), { code: 'PROJECT_BUSY' })
  await reopened.setInstance(secondId, { phase: 'ready' })
  await reopened.setTaskPhase(secondId, 'failed')
  await reopened.assign(assignment, routing)
  assert.equal(reopened.project(secondId), undefined)
  assert.equal(reopened.designIdOf(assignment.projectId), routing.designId)
  await assert.rejects(reopened.setTaskPhase(secondId, 'completed'), { code: 'PROJECT_NOT_FOUND' })
  await assert.rejects(reopened.assign(second), { code: 'OWNERSHIP_CONFLICT' })
  assert.equal(reopened.status(assignment.projectId).taskPhase, 'assigned')
})

test('a failed write leaves the old child verified and the queued retry rechecks live activity', async () => {
  let fail = false
  const { domain } = memoryDomain(undefined, { beforePut: () => {
    if (fail) throw new Error('write failed')
  } })
  const state = createProjectState(domain)
  await state.assign(assignment)
  await state.setTaskPhase(assignment.projectId, 'completed')
  fail = true
  await assert.rejects(state.assign(second, routing), /write failed/u)
  fail = false
  let idle = true
  const retry = state.assign(second, { ...routing, canSwitch: () => idle })
  idle = false
  await assert.rejects(retry, { code: 'PROJECT_BUSY' })
  assert.equal(state.isOwnershipVerified(assignment.projectId), true)
  assert.equal(state.designIdOf(secondId), undefined)
  assert.equal(state.design(routing.designId).childSessionId, assignment.projectId)
})

test('neither execution address admits work while a controller change is being persisted', async () => {
  const entered = Promise.withResolvers(), release = Promise.withResolvers()
  let pause = false
  const state = createProjectState(memoryDomain(undefined, { beforePut: async () => {
    if (pause) { entered.resolve(); await release.promise }
  } }).domain)
  await state.assign(assignment)
  await state.setTaskPhase(assignment.projectId, 'completed')
  pause = true
  const switching = state.assign(second, routing)
  await entered.promise
  try {
    assert.equal(state.project(assignment.projectId), undefined)
    assert.equal(state.project(secondId), undefined)
    assert.equal(state.isOwnershipVerified(assignment.projectId), false)
  } finally { release.resolve(); await switching }
  assert.equal(state.isOwnershipVerified(secondId), true)
})

test('only one competing open can claim an idle design and stale writes cannot change the winner', async () => {
  const state = createProjectState(memoryDomain().domain)
  await state.assign(assignment, routing)
  await state.setTaskPhase(assignment.projectId, 'completed')
  const winner = state.assign(second, routing)
  const loser = assert.rejects(state.assign(assignment, routing), { code: 'PROJECT_BUSY' })
  const late = assert.rejects(state.setInstance(assignment.projectId, { phase: 'ready' }), { code: 'PROJECT_NOT_FOUND' })
  await Promise.all([winner, loser, late])
  assert.deepEqual(state.design(routing.designId), await winner)
  await assert.rejects(state.assign(second, routing), { code: 'PROJECT_BUSY' })
  await state.setInstance(secondId, { phase: 'ready' })
  await state.setTaskPhase(secondId, 'completed')
  assert.equal((await state.assign(second, routing)).instance.phase, 'not-started')
})

test('routing protects ongoing tasks, native transitions, and uncertain outcomes', async () => {
  const state = createProjectState(memoryDomain().domain)
  await state.assign(assignment)
  for (const phase of ['assigned', 'working', 'paused', 'interrupted']) {
    await state.setTaskPhase(assignment.projectId, phase)
    await assert.rejects(state.assign(second, routing), { code: 'PROJECT_BUSY' })
  }
  await state.setTaskPhase(assignment.projectId, 'completed')
  await assert.rejects(state.assign(second, { ...routing, canSwitch: () => false }), { code: 'PROJECT_BUSY' })
  await assert.rejects(state.assign({ ...assignment, assignment: { action: 'create' } }, routing), { code: 'ALREADY_EXISTS' })
  await assert.rejects(state.assign({ ...assignment, controllerSessionId: 'controller-two' }, routing), { code: 'OWNERSHIP_CONFLICT' })
  await assert.rejects(state.assign({ ...second, assignment: { action: 'create' } }, routing), { code: 'OWNERSHIP_CONFLICT' })
  await assert.rejects(state.assign({ ...second, designPath: 'C:/Boards/other.rpcb' }, routing), { code: 'OWNERSHIP_CONFLICT' })
  for (const phase of ['launching', 'binding', 'closing']) {
    await state.setInstance(assignment.projectId, { phase })
    await assert.rejects(state.assign(second, routing), { code: 'PROJECT_BUSY' })
  }
  await state.setInstance(assignment.projectId, { phase: 'unknown', failureCode: 'TIMEOUT' })
  await assert.rejects(state.assign(second, routing), { code: 'OUTCOME_UNKNOWN' })
  await assert.rejects(state.assign(assignment, routing), { code: 'OUTCOME_UNKNOWN' })
})

test('questions stay with the current child and block handover until consumed', async () => {
  const state = createProjectState(memoryDomain().domain)
  const otherId = `rededa-${'c'.repeat(64)}`
  const other = { ...assignment, designPath: 'C:/Boards/other.rpcb', projectId: otherId, childSessionId: otherId }
  await state.assign(other)
  await state.assign(second, routing)
  await assert.rejects(
    state.assign({ ...other, projectId: secondId, childSessionId: secondId }, { ...routing, designId: otherId }),
    { code: 'OWNERSHIP_CONFLICT' },
  )
  await state.requestRestrictedQuestion(secondId, { id: 'q', question: 'Keep placement?' })
  await assert.rejects(state.assign(assignment, routing), { code: 'QUESTION_PENDING' })
  const response = { projectId: secondId, controllerSessionId: assignment.controllerSessionId, questionId: 'q', answer: { custom: 'Yes' } }
  assert.equal(await state.answerRestrictedQuestion(response), false)
  await assert.rejects(state.answerRestrictedQuestion({ ...response, projectId: routing.designId }), { code: 'PROJECT_NOT_FOUND' })
  assert.equal(await state.answerRestrictedQuestion({ ...response, controllerSessionId: second.controllerSessionId }), true)
  await state.setTaskPhase(secondId, 'completed')
  await assert.rejects(state.assign(assignment, routing), { code: 'QUESTION_PENDING' })
  assert.equal(state.answeredRestrictedQuestion(secondId).answer.custom, 'Yes')
  assert.equal(await state.completeRestrictedQuestion(secondId, 'q'), true)
  await state.assign(assignment, routing)
  assert.equal(state.answeredRestrictedQuestion(assignment.projectId), undefined)
  assert.equal(state.status(otherId).taskPhase, 'assigned')
  assert.equal(state.list(assignment.controllerSessionId).length, 2)
})

test('restored child ids cannot identify two designs or shadow another design key', async () => {
  const { domain, medium } = memoryDomain()
  const record = await createProjectState(domain).assign(assignment)
  medium.projects.set(secondId, { ...record, designPath: 'C:/Boards/other.rpcb' })
  assert.throws(() => createProjectState(domain), { code: 'OWNERSHIP_CONFLICT' })
  const thirdId = `rededa-${'c'.repeat(64)}`
  medium.projects.set(assignment.projectId, { ...record, projectId: thirdId, childSessionId: thirdId })
  assert.throws(() => createProjectState(domain), { code: 'OWNERSHIP_CONFLICT' })
})

test('controller mode defaults from configuration and the latest durable write wins', async () => {
  const { domain } = memoryDomain()
  const state = createProjectState(domain, { defaultMode: 'restricted', now: () => 10 })
  assert.equal(state.mode('controller-one'), 'restricted')
  await state.setMode('controller-one', 'autonomous')
  await state.setMode('controller-one', 'restricted')
  assert.equal(state.mode('controller-one'), 'restricted')
})

test('project ownership and assignment survive reopen and reject a second owner', async () => {
  const first = memoryDomain()
  const state = createProjectState(first.domain, { now: () => 20 })
  await state.assign(assignment)

  const reopened = createProjectState(memoryDomain(first.medium).domain, { now: () => 30 })
  assert.deepEqual(reopened.project(assignment.projectId), {
    ...assignment,
    taskPhase: 'assigned',
    instance: { phase: 'not-started' },
    assignedAt: 20,
    updatedAt: 20,
  })
  await assert.rejects(
    reopened.assign({ ...assignment, controllerSessionId: 'controller-two' }),
    error => error instanceof ProjectStateError && error.code === 'OWNERSHIP_CONFLICT',
  )
  await assert.rejects(
    state.assign({ ...assignment, childSessionId: `rededa-${'b'.repeat(64)}` }),
    error => error instanceof ProjectStateError && error.code === 'INVALID_OWNERSHIP',
  )
  assert.equal(reopened.status(assignment.projectId).ownershipState, 'unverified')
  assert.equal(reopened.isOwnershipVerified(assignment.projectId), false)
  await assert.rejects(
    reopened.setInstance(assignment.projectId, { phase: 'ready' }),
    error => error instanceof ProjectStateError && error.code === 'OWNERSHIP_UNVERIFIED',
  )
  assert.equal(reopened.verifyOwnership({
    projectId: assignment.projectId,
    childSessionId: assignment.childSessionId,
    controllerSessionId: 'controller-two',
    designPath: assignment.designPath,
    workspacePath: assignment.workspacePath,
  }), false)
  assert.equal(reopened.verifyOwnership({
    projectId: assignment.projectId,
    childSessionId: assignment.childSessionId,
    controllerSessionId: assignment.controllerSessionId,
    designPath: assignment.designPath,
    workspacePath: assignment.workspacePath,
  }), true)
  assert.equal(reopened.isOwnershipVerified(assignment.projectId), true)
  assert.equal(reopened.status(assignment.projectId).ownershipState, 'verified')
})

test('the formal domain restores the current alias and rejects a misdirected pending question', async () => {
  const { backend, pool } = persistentBackend()
  const host = storageContext(backend)
  const open = () => openProjectState({ storageDomain: host.facility })
  const first = await open()
  await first.assign(second, routing)
  await first.requestRestrictedQuestion(secondId, { id: 'q', question: 'Keep placement?' })
  await first.close()
  const rows = pool.media.get(rededaProjectStateSpec.name).tables.get('projects')
  const question = rows.get(routing.designId).pendingQuestion
  question.childSessionId = assignment.childSessionId
  await assert.rejects(open(), { code: 'OWNERSHIP_CONFLICT' })
  question.childSessionId = secondId
  const reopened = await open()
  assert.equal(reopened.designIdOf(secondId), routing.designId)
  assert.equal(reopened.status(secondId).waitingForAnswer, true)
  assert.equal(reopened.project(routing.designId), undefined)
  await reopened.close()
  await host.ctx.fiber.dispose()
})

test('the formal storage domain restores state across host lifecycles and refuses invalid media', async () => {
  const firstBackend = persistentBackend()
  const firstHost = storageContext(firstBackend.backend)
  const first = await openProjectState({ storageDomain: firstHost.facility }, { now: () => 21 })
  await first.setMode(assignment.controllerSessionId, 'restricted')
  await first.assign(assignment)
  await first.setInstance(assignment.projectId, { phase: 'failed', failureCode: 'EDITOR_NOT_VERIFIED' })
  await first.requestRestrictedQuestion(assignment.projectId, { id: 'persisted-question', question: 'Retry the editor connection?' })
  await first.close()
  await firstHost.ctx.fiber.dispose()

  const secondBackend = persistentBackend(firstBackend.pool)
  const secondHost = storageContext(secondBackend.backend)
  const reopened = await openProjectState({ storageDomain: secondHost.facility }, { now: () => 22 })
  assert.equal(reopened.mode(assignment.controllerSessionId), 'restricted')
  assert.deepEqual(reopened.status(assignment.projectId), {
    projectId: assignment.projectId,
    childSessionId: assignment.childSessionId,
    controllerSessionId: assignment.controllerSessionId,
    designPath: assignment.designPath,
    ownershipState: 'unverified',
    taskPhase: 'waiting',
    instancePhase: 'failed',
    waitingForAnswer: true,
    failureCode: 'EDITOR_NOT_VERIFIED',
  })
  assert.equal(reopened.verifyOwnership({
    projectId: assignment.projectId,
    childSessionId: assignment.childSessionId,
    controllerSessionId: assignment.controllerSessionId,
    designPath: assignment.designPath,
    workspacePath: assignment.workspacePath,
  }), true)
  await reopened.close()
  await secondHost.ctx.fiber.dispose()

  const malformedBackend = persistentBackend()
  malformedBackend.pool.versions.set(rededaProjectStateSpec.name, rededaProjectStateSpec.version)
  malformedBackend.pool.media.set(rededaProjectStateSpec.name, {
    global: null,
    tables: new Map([['projects', new Map([[assignment.projectId, { projectId: assignment.projectId }]])]]),
  })
  const malformedHost = storageContext(malformedBackend.backend)
  await assert.rejects(openProjectState({ storageDomain: malformedHost.facility }), /does not match its schema/u)
  await malformedHost.ctx.fiber.dispose()

  const newerBackend = persistentBackend()
  newerBackend.pool.versions.set(rededaProjectStateSpec.name, rededaProjectStateSpec.version + 1)
  const newerHost = storageContext(newerBackend.backend)
  await assert.rejects(openProjectState({ storageDomain: newerHost.facility }), /version mismatch/u)
  await newerHost.ctx.fiber.dispose()
})

test('concurrent first assignments serialize before checking ownership', async () => {
  const firstWrite = Promise.withResolvers()
  let blocked = true
  const fixture = memoryDomain(undefined, { beforePut: async name => {
    if (name === 'projects' && blocked) {
      blocked = false
      await firstWrite.promise
    }
  } })
  const state = createProjectState(fixture.domain, { now: () => 25 })
  const first = state.assign(assignment)
  await new Promise(resolve => setImmediate(resolve))
  const conflicting = state.assign({ ...assignment, controllerSessionId: 'controller-two' })
  firstWrite.resolve()
  await first
  await assert.rejects(
    conflicting,
    error => error instanceof ProjectStateError && error.code === 'OWNERSHIP_CONFLICT',
  )
  assert.equal(state.project(assignment.projectId).controllerSessionId, assignment.controllerSessionId)
})

test('reassignment resets task state and launch claiming is atomic with later assignments', async () => {
  const { domain } = memoryDomain()
  const state = createProjectState(domain, { now: (() => { let value = 30; return () => value++ })() })
  await state.assign(assignment)
  await state.setTaskPhase(assignment.projectId, 'completed')
  await state.assign({ ...assignment, assignment: { ...assignment.assignment, objective: 'Inspect the return paths.' } })
  assert.equal(state.status(assignment.projectId).taskPhase, 'assigned')
  assert.equal(await state.beginLaunch({
    projectId: assignment.projectId,
    childSessionId: assignment.childSessionId,
    controllerSessionId: assignment.controllerSessionId,
    designPath: assignment.designPath,
    workspacePath: assignment.workspacePath,
    action: assignment.assignment.action,
  }), true)
  assert.equal(state.status(assignment.projectId).taskPhase, 'working')
  assert.equal(state.status(assignment.projectId).instancePhase, 'launching')
  await assert.rejects(
    state.assign({ ...assignment, assignment: { ...assignment.assignment, objective: 'A newer assignment.' } }),
    error => error instanceof ProjectStateError && error.code === 'PROJECT_BUSY',
  )
})

test('operational status omits task and question text while retaining actionable failure state', async () => {
  const { domain } = memoryDomain()
  const state = createProjectState(domain, { now: () => 40 })
  await state.assign(assignment)
  await assert.rejects(
    state.setTaskPhase(assignment.projectId, 'waiting'),
    error => error instanceof ProjectStateError && error.code === 'NO_PENDING_QUESTION',
  )
  await state.setTaskPhase(assignment.projectId, 'working')
  await state.setInstance(assignment.projectId, { phase: 'failed', failureCode: 'EDITOR_NOT_VERIFIED' })
  await state.requestRestrictedQuestion(assignment.projectId, {
    id: 'question-one',
    question: 'May I replace the selected footprint?',
    options: [{ label: 'Replace' }, { label: 'Keep' }],
    blockedOn: 'footprint-selection',
  })

  const status = state.status(assignment.projectId)
  assert.deepEqual(status, {
    projectId: assignment.projectId,
    childSessionId: assignment.childSessionId,
    controllerSessionId: assignment.controllerSessionId,
    designPath: assignment.designPath,
    ownershipState: 'verified',
    taskPhase: 'waiting',
    instancePhase: 'failed',
    waitingForAnswer: true,
    failureCode: 'EDITOR_NOT_VERIFIED',
  })
  assert.equal(JSON.stringify(status).includes('footprint'), false)
  assert.equal(JSON.stringify(status).includes('power tree'), false)
})

test('restricted questions accept only the owning controller and matching request id', async () => {
  const { domain } = memoryDomain()
  const state = createProjectState(domain, { now: () => 50 })
  await state.assign(assignment)
  const request = {
    id: 'question-one',
    question: 'Choose the target layer.',
    detail: 'This blocks via placement.',
    options: [{ label: 'Top' }, { label: 'Bottom', description: 'Use the bottom copper layer.' }],
    blockedOn: 'via-placement',
  }
  await state.requestRestrictedQuestion(assignment.projectId, request)
  assert.deepEqual(await state.requestRestrictedQuestion(assignment.projectId, {
    ...request,
    id: 'replacement-id',
  }), request)
  await assert.rejects(
    state.requestRestrictedQuestion(assignment.projectId, {
      id: 'different-question',
      question: 'Choose a different target layer.',
    }),
    error => error instanceof ProjectStateError && error.code === 'QUESTION_PENDING',
  )

  assert.equal(await state.answerRestrictedQuestion({
    projectId: assignment.projectId,
    controllerSessionId: 'controller-two',
    questionId: 'question-one',
    answer: { selected: ['Top'] },
  }), false)
  assert.equal(await state.answerRestrictedQuestion({
    projectId: assignment.projectId,
    controllerSessionId: assignment.controllerSessionId,
    questionId: 'question-two',
    answer: { selected: ['Top'] },
  }), false)
  assert.equal(state.status(assignment.projectId).waitingForAnswer, true)

  assert.equal(await state.answerRestrictedQuestion({
    projectId: assignment.projectId,
    controllerSessionId: assignment.controllerSessionId,
    questionId: 'question-one',
    answer: { selected: ['Top'] },
  }), true)
  assert.equal(await state.answerRestrictedQuestion({
    projectId: assignment.projectId,
    controllerSessionId: assignment.controllerSessionId,
    questionId: 'question-one',
    answer: { selected: ['Top'] },
  }), true)
  assert.equal(await state.answerRestrictedQuestion({
    projectId: assignment.projectId,
    controllerSessionId: assignment.controllerSessionId,
    questionId: 'question-one',
    answer: { selected: ['Bottom'] },
  }), false)
  assert.equal(state.status(assignment.projectId).waitingForAnswer, false)
  assert.deepEqual(state.answeredRestrictedQuestion(assignment.projectId), {
    id: 'question-one',
    question: 'Choose the target layer.',
    detail: 'This blocks via placement.',
    options: [{ label: 'Top' }, { label: 'Bottom', description: 'Use the bottom copper layer.' }],
    blockedOn: 'via-placement',
    answer: { selected: ['Top'] },
  })
  assert.equal(await state.completeRestrictedQuestion(assignment.projectId, 'question-two'), false)
  assert.equal(await state.completeRestrictedQuestion(assignment.projectId, 'question-one'), true)
  assert.equal(state.answeredRestrictedQuestion(assignment.projectId), undefined)
})

test('the durable schemas reject malformed restored records', () => {
  assert.equal(rededaProjectStateSpec.tables.controllers.valueSchema.safeParse({ mode: 'automatic' }).success, false)
  assert.equal(rededaProjectStateSpec.tables.projects.valueSchema.safeParse({
    ...assignment,
    taskPhase: 'assigned',
    instance: { phase: 'ready', failureCode: 'IMPOSSIBLE_WITH_READY' },
    assignedAt: 1,
    updatedAt: 1,
  }).success, false)
  assert.equal(rededaProjectStateSpec.tables.projects.valueSchema.safeParse({
    ...assignment,
    childSessionId: `rededa-${'b'.repeat(64)}`,
    taskPhase: 'assigned',
    instance: { phase: 'not-started' },
    assignedAt: 1,
    updatedAt: 1,
  }).success, false)
})


test('circuit analysis scenario survives durable restoration', async () => {
  const storage = persistentBackend()
  const first = storageContext(storage.backend)
  const initial = await openProjectState({ storageDomain: first.facility }, { defaultMode: 'autonomous' })
  const request = { ...assignment, assignment: { action: 'open', scenario: 'circuit-evidence', objective: 'Analyze U6.' } }
  await initial.assign(request)
  await initial.close()
  await first.ctx.fiber.dispose()
  const second = storageContext(persistentBackend(storage.pool).backend)
  const restored = await openProjectState({ storageDomain: second.facility }, { defaultMode: 'autonomous' })
  try { assert.deepEqual(restored.project(assignment.projectId).assignment, request.assignment) }
  finally { await restored.close(); await second.ctx.fiber.dispose() }
})
