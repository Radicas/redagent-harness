import assert from 'node:assert/strict'
import test from 'node:test'
import { findComponent } from '../capabilities/find-component.js'
import { moveComponent } from '../capabilities/move-component.js'
import { rotateComponent } from '../capabilities/rotate-component.js'
import { checkComponentPlan } from '../runner/component-plan.js'
import { checkSequence } from '../runner/sequence.js'

const request = { refdes: 'R17', dx: -2, dy: 1, unit: 'mm', angle_deg: -90 }
function fixture() {
  const methods = new Map([findComponent, moveComponent, rotateComponent].map(method => [method.id, {
    ...method, query: assert.fail, prepare: assert.fail, verify: assert.fail, calls: assert.fail,
  }]))
  return { methods, authorized: true, dependencies: new Set(methods.keys()) }
}

test('checks four inputs without invoking providers or passing editor handles', () => {
  const result = checkComponentPlan(request, fixture())
  assert.equal(result.status, 'validated')
  assert.deepEqual(result.steps.map(step => step.skill), ['find-component', 'move-component', 'rotate-component', 'find-component'])
  assert.deepEqual(result.steps.map(step => step.input), [
    { refdes: 'R17' }, { refdes: 'R17', dx: -2, dy: 1, unit: 'mm' },
    { refdes: 'R17', angle_deg: -90 }, { refdes: 'R17' },
  ])
  assert.notEqual(result.steps[0].input, result.steps[3].input)
  assert.deepEqual(checkSequence({ version: 1, steps: result.steps }, fixture()), result)
})

const lookup = { skill: 'find-component', version: 1, input: { refdes: 'C20' } }
test('explicit sequences preserve order and separate repeated capability inputs', () => {
  const steps = [lookup, { ...lookup, input: { refdes: 'R17' } }, lookup]
  const result = checkSequence({ version: 1, steps }, fixture())
  assert.deepEqual(result, { status: 'validated', steps })
  assert.notEqual(result.steps[0].input, result.steps[2].input)
})

test('a rejected request or late step exposes no runnable prefix', () => {
  const plan = { version: 1, steps: [lookup] }
  for (const patch of [{ version: 2 }, { steps: [] }, { authorized: true }, { editor: {} }]) {
    assert.deepEqual(checkSequence({ ...plan, ...patch }, fixture()), { status: 'blocked', reason: 'invalid_input' })
  }
  for (const [step, reason] of [
    [{ ...lookup, version: 2 }, 'method_mismatch'], [{ ...lookup, skill: 'unlisted' }, 'undeclared_dependency'],
    [{ ...lookup, skipVerification: true }, 'invalid_input'], [{ ...lookup, input: { refdes: 'C20', token: 'old' } }, 'invalid_input'],
    [{ skill: 'move-component', version: 1, input: { refdes: 'C20', dx: 0, dy: 0, unit: 'mm' } }, 'invalid_input'],
    [{ skill: 'rotate-component', version: 1, input: { refdes: 'C20', angle_deg: 1e-15 } }, 'invalid_input'],
  ]) {
    assert.deepEqual(checkSequence({ version: 1, steps: [lookup, step] }, fixture()), { status: 'blocked', reason })
  }
  assert.deepEqual(checkSequence(plan, { ...fixture(), authorized: false }), { status: 'blocked', reason: 'not_authorized' })
})

test('rejects invalid inputs and caller-supplied authority', () => {
  for (const patch of [{ unit: undefined }, { unit: 'inch-invalid' }, { dx: Infinity }, { dx: 0, dy: 0 },
    { refdes: '*' }, { angle_deg: 0 }, { angle_deg: 360 }, { authorized: true }, { token: 'old' }]) {
    assert.equal(checkComponentPlan({ ...request, ...patch }, fixture()).status, 'blocked')
  }
})

test('refuses the entire plan for denied access, undeclared dependencies and version drift', () => {
  const context = fixture()
  context.methods.get('rotate-component').version++
  for (const [scope, reason] of [[context, 'method_mismatch'], [{ ...fixture(), authorized: false }, 'not_authorized'],
    [{ ...fixture(), dependencies: new Set(['find-component', 'move-component']) }, 'undeclared_dependency'],
    [{ ...fixture(), methods: new Map() }, 'method_mismatch']]) {
    assert.deepEqual(checkComponentPlan(request, scope), { status: 'blocked', reason })
  }
})
