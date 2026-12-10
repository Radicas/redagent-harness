import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  actionAllowsCapability,
  actionSkills,
  loadBusinessActions,
  parseBusinessActions,
} from '../business-actions.js'

const skill = id => ({
  id,
  kind: 'skill',
  lifecycle: 'product',
  userInvocable: true,
  entry: `skills/${id}/SKILL.md`,
  requires: [],
})

test('an action resolves the transitive atomic skills that grant its editor tools', () => {
  const actions = parseBusinessActions([
    skill('draw-outline'),
    skill('save-pcb'),
    {
      id: 'prepare-board',
      kind: 'business',
      lifecycle: 'product',
      userInvocable: true,
      entry: 'bussiness/prepare-board/SKILL.md',
      requires: ['draw-outline', 'save-pcb'],
    },
    {
      id: 'smoke-board',
      kind: 'scenario',
      lifecycle: 'development',
      userInvocable: true,
      entry: 'bussiness/smoke-board/SKILL.md',
      requires: ['prepare-board'],
    },
  ], 'fixture actions')

  assert.deepEqual(actionSkills(actions.get('smoke-board')), ['draw-outline', 'save-pcb'])
  assert.equal(actionAllowsCapability(actions.get('smoke-board'), { skills: ['save-pcb'] }), true)
  assert.equal(actionAllowsCapability(actions.get('draw-outline'), { skills: ['save-pcb'] }), false)
})

test('invalid action catalogs fail before any action is exposed', () => {
  const invalid = [
    [],
    [{ ...skill('Bad') }],
    [{ ...skill('draw-outline'), entry: '../outside/SKILL.md' }],
    [{ ...skill('draw-outline'), requires: ['missing'] }],
    [{ ...skill('draw-outline'), requires: ['draw-outline'] }],
    [skill('draw-outline'), { ...skill('draw-outline') }],
  ]

  for (const rows of invalid) {
    assert.throws(() => parseBusinessActions(rows, 'fixture actions'), /action catalog|business action|dependency|cycle/iu)
  }
})

test('the shipped catalog hides development scenarios unless the host enables them', () => {
  const product = loadBusinessActions()
  assert.ok(product.has('save-pcb'))
  assert.equal(product.has('pcb-min-loop'), false)

  const development = loadBusinessActions({ includeDevelopment: true })
  const loop = development.get('pcb-min-loop')
  assert.equal(loop.kind, 'scenario')
  assert.equal(loop.lifecycle, 'development')
  assert.ok(loop.body.includes('# PCB 编辑链路最小闭环'))
  for (const required of ['draw-rectangle-outline', 'import-netlist', 'place-components', 'save-pcb', 'exit-pcb']) {
    assert.ok(actionSkills(loop).includes(required), required)
  }
})

test('the RedAgent development bundle explicitly enables development actions', () => {
  const patch = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  assert.match(patch, /includeDevelopmentActions:\s*true/u)
})
