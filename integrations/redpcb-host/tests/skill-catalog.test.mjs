import assert from 'node:assert/strict'
import test from 'node:test'
import { loadBusinessActions } from '../business-actions.js'
import { registerSkillCatalog } from '../skill-catalog.js'

function mount(actions) {
  let provider
  const autonomous = { id: 'autonomous' }
  const restricted = { id: 'restricted' }
  const managed = new Set([autonomous, restricted])
  const ctx = {
    tools: { include: value => { provider = value; return () => { provider = undefined } } },
    effect: apply => apply(),
  }
  const catalog = registerSkillCatalog(ctx, { actions, isManagedChild: agent => managed.has(agent) })
  return { provider, catalog, autonomous, restricted }
}

test('autonomous and restricted project children receive the same complete product catalog', async () => {
  const fixture = mount(loadBusinessActions())
  for (const child of [fixture.autonomous, fixture.restricted]) {
    assert.deepEqual(fixture.provider.getAll(child).map(tool => tool.name), ['rededa_list_skills', 'rededa_read_skill'])
    const listed = await fixture.provider.get('rededa_list_skills', child).execute({}, { agent: child })
    assert.equal(listed.status, 'ok')
    assert.equal(listed.skills.length, 20)
    assert.ok(listed.skills.some(skill => skill.id === 'project-snapshot'))
    assert.ok(listed.skills.some(skill => skill.id === 'layout-overview' && skill.kind === 'skill'))
    assert.ok(listed.skills.some(skill => skill.id === 'save-pcb' && skill.kind === 'skill'))
    assert.ok(!listed.skills.some(skill => skill.id === 'pcb-min-loop'))
  }
  assert.equal(fixture.provider.get('rededa_list_skills', { id: 'other' }), undefined)
  assert.equal(fixture.provider.get('rededa_read_skill', { id: 'other' }), undefined)
})

test('development actions are configuration-owned and reading one body never narrows the catalog', async () => {
  const fixture = mount(loadBusinessActions({ includeDevelopment: true }))
  const list = fixture.provider.get('rededa_list_skills', fixture.autonomous)
  const read = fixture.provider.get('rededa_read_skill', fixture.autonomous)
  const before = await list.execute({}, { agent: fixture.autonomous })
  assert.equal(before.skills.length, 24)
  assert.ok(before.skills.some(skill => skill.id === 'layout-overview'))
  assert.ok(before.skills.some(skill => skill.id === 'pcb-min-loop' && skill.kind === 'scenario'))
  const workflow = await read.execute({ skill: 'pcb-min-loop' }, { agent: fixture.autonomous })
  assert.equal(workflow.status, 'ok')
  assert.match(workflow.content, /# PCB 编辑链路最小闭环/u)
  const atomic = await read.execute({ skill: 'move-component' }, { agent: fixture.autonomous })
  assert.match(atomic.content, /# 移动器件/u)
  const after = await list.execute({}, { agent: fixture.autonomous })
  assert.deepEqual(after.skills, before.skills)
  assert.deepEqual(fixture.provider.getAll(fixture.autonomous).map(tool => tool.name), ['rededa_list_skills', 'rededa_read_skill'])
  assert.equal((await read.execute({ skill: 'missing' }, { agent: fixture.autonomous })).reason, 'invalid_skill')
})

test('auto layout has a separate development workflow and cannot inherit the smoke test finish', async () => {
  const actions = loadBusinessActions({ includeDevelopment: true })
  const product = loadBusinessActions()
  const { provider, autonomous: agent } = mount(actions)
  const read = provider.get('rededa_read_skill', agent)
  const scenario = actions.get('pcb-auto-layout')
  assert.equal(scenario?.kind, 'scenario')
  assert.deepEqual(scenario.requires.slice(0, 4), actions.get('pcb-min-loop').requires.slice(0, 4))
  for (const skill of ['pcb-auto-layout', 'plan-component-layout', 'review-component-layout']) {
    assert.equal(product.has(skill), false)
    const result = await read.execute({ skill }, { agent })
    assert.equal(result.status, 'ok')
    assert.ok(result.content.length > 100)
    if (skill === scenario.id) {
      assert.deepEqual([...result.content.matchAll(/^\| (\d+) \|/gm)].map(m => m[1]), ['0','1','2','3','4','5'])
      for (const id of scenario.requires) assert.ok(result.content.includes('`' + id + '`'), id)
    } else assert.ok(scenario.skills.includes(skill))
  }
  for (const skill of ['exit-pcb','export-gerber','export-pdf','create-copper-rectangle','merge-copper','create-copper-void']) {
    assert.equal(scenario.skills.includes(skill), false)
    assert.ok(actions.get('pcb-min-loop').skills.includes(skill))
  }
})
