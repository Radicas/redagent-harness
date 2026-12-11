import assert from 'node:assert/strict'
import test from 'node:test'
import { loadBusinessActions } from '../business-actions.js'
import { registerSkillCatalog } from '../skill-catalog.js'

test('a managed child can read any enabled domain skill without a controller action handoff', async () => {
  const child = { id: `rededa-${'a'.repeat(64)}` }
  const root = { id: 'controller' }
  let provider
  const ctx = {
    tools: { include: value => { provider = value; return () => {} } },
    effect: apply => apply(),
  }
  registerSkillCatalog(ctx, { actions: loadBusinessActions({ includeDevelopment: true }), isManagedChild: agent => agent === child })
  assert.equal(provider.get('rededa_assign_action', root), undefined)
  assert.equal(provider.get('rededa_assign_action', child), undefined)
  const reader = provider.get('rededa_read_skill', child)
  assert.ok(reader.parameters.properties.skill.enum.includes('new-pcb'))
  assert.ok(reader.parameters.properties.skill.enum.includes('move-component'))
  assert.ok(reader.parameters.properties.skill.enum.includes('pcb-min-loop'))
  assert.match((await reader.execute({ skill: 'save-pcb' }, { agent: child })).content, /# 保存 PCB/u)
  assert.match((await reader.execute({ skill: 'draw-rectangle-outline' }, { agent: child })).content, /# 画矩形板框或轮廓/u)
})
