import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import * as host from '../index.js'

const resolve = createRequire(new URL('../../../packages/core/tools/package.json', import.meta.url)).resolve
const load = name => import(pathToFileURL(resolve(name)).href)
const { Context } = await load('@deepseek-ai/cordis')
const { Session } = await load('@deepseek-ai/dsh-session')
const { default: Projection } = await load('@deepseek-ai/dsh-session-projection')
const { default: SystemPrompt } = await load('@deepseek-ai/dsh-system-prompt')
const { default: Tools } = await load('@deepseek-ai/dsh-tools')

test('only the ordinary RedAgent controller admits the skill body in its first system message', async () => {
  const ctx = new Context()
  try {
    ctx.provide('agents', { get: () => undefined })
    await ctx.plugin(Projection)
    await ctx.plugin(SystemPrompt, {})
    await ctx.plugin(Tools)
    await ctx.plugin(await load('@deepseek-ai/dsh-tool-registry-native'))
    const firstText = async (id, header = {}) => {
      const session = Session.create(id, [], { ...Session.create(id).header, ...header })
      return (await ctx.systemPrompt.assemble({ session })).systemUpdates(false)
        .flatMap(({ message }) => message.content.map(block => block.text)).join('\n')
    }
    const title = '# RedAgent 主控工作规则'
    assert.ok(!(await firstText('without-bundle')).includes(title))
    const fiber = ctx.plugin(host)
    await fiber
    const first = await firstText('controller')
    assert.ok(first.includes(title), 'controller first request lacks the supervisor instructions')
    assert.ok(!first.includes('## 开发期编辑链路冒烟'))
    const body = readFileSync(new URL('../../../rededa_bussiness_package/主控Agent/skill.md', import.meta.url), 'utf8').split(title)[1].trim()
    assert.ok(first.includes(body))
    for (const [id, header] of [['worker', { origin: 'subagent' }], [`rededa-${'a'.repeat(64)}`, {}], ['side', { origin: 'side' }]]) {
      assert.ok(!(await firstText(id, header)).includes(title))
    }
    await fiber.dispose()
    assert.ok(!(await firstText('unloaded')).includes(title))
    const development = ctx.plugin(host, { includeDevelopmentActions: true })
    await development
    assert.ok((await firstText('development-controller')).includes('## 开发期编辑链路冒烟'))
    await development.dispose()
  } finally { await ctx.fiber.dispose() }
})
