import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { link, mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createOutput } from '../performance/output.js'

async function workspace(t) {
  const root = await mkdtemp(join(tmpdir(), 'redpcb-output-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

function snapshot() {
  return {
    runId: randomUUID(), scenario: '示例板', controller: 'main', engineer: 'pcb', hostVersion: '1.2',
    businessVersion: '2.3', commit: 'abc123', startedAt: '2026-01-10T00:00:00Z', temperature: 'cold', status: 'running',
    metrics: { totalMs: null, observedMs: 95, netMs: 80, waitMs: 15, unclassifiedMs: 10,
      modelCount: 1, modelMs: 50, toolCount: 1, toolMs: 20, inputTokens: 128, firstAvgMs: 12,
      byRole: { engineer: { modelCount: 1, modelMs: 50 } }, byCategory: { geometry: { count: 1, ms: 20 } },
      modelRanking: [{ name: 'plan', role: 'engineer', step: 2, ms: 50 }],
      toolRanking: [{ name: 'inspect', role: 'engineer', step: 1, ms: 20 }] },
    models: ['model-A'],
    steps: Array.from({ length: 18 }, (_, i) => ({
      step: i + 1, label: `阶段${i + 1}`, totalMs: [20, 50][i] ?? null,
      methods: i === 0 ? ['read|board'] : [], status: i < 2 ? 'done' : 'pending',
    })),
    spans: [
      { kind: 'tool', name: 'inspect', step: 1, start: 10, end: 30 },
      { kind: 'model', name: 'plan', step: 2, start: 30, end: 80 },
      { kind: 'wait', name: 'approval', start: 80, end: 95 },
      { kind: 'tool', name: 'unfinished', start: 95, end: null },
    ],
  }
}

test('flush coalesces pending snapshots by run and replaces files without editing the old inode', async t => {
  const dir = join(await workspace(t), 'reports')
  const output = createOutput(dir)
  const a = snapshot(), b = snapshot()
  let reads = 0
  output.publish({ ...a, get metrics() { reads++; return a.metrics } })
  output.publish(b)
  output.publish(a)
  await Promise.all([output.flush(), output.flush()])
  assert.equal(reads, 0)
  assert.deepEqual((await readdir(dir)).sort(), [a, b].flatMap(r => [`${r.runId}.json`, `${r.runId}.md`]).sort())
  const file = join(dir, a.runId)
  for (const ext of ['json', 'md']) await link(`${file}.${ext}`, `${file}.old.${ext}`)
  const done = { ...a, status: 'completed' }
  output.publish(done)
  await output.flush()
  assert.deepEqual(JSON.parse(await readFile(`${file}.old.json`, 'utf8')), a)
  assert.deepEqual(JSON.parse(await readFile(`${file}.json`, 'utf8')), done)
  assert.match(await readFile(`${file}.old.md`, 'utf8'), /running/)
  assert.match(await readFile(`${file}.md`, 'utf8'), /completed/)
})

test('flush includes a newer snapshot published during serialization', async t => {
  const dir = await workspace(t)
  const output = createOutput(dir)
  const final = snapshot()
  output.publish({ ...final, status: 'initial', toJSON() {
    output.publish(final)
    return { ...final, status: 'initial' }
  } })
  await output.flush()
  assert.deepEqual(JSON.parse(await readFile(join(dir, `${final.runId}.json`), 'utf8')), final)
})

test('Markdown preserves unknowns and ranks only measured calls and steps', async t => {
  const dir = await workspace(t)
  const output = createOutput(dir)
  const report = snapshot()
  output.publish(report)
  await output.flush()
  const md = await readFile(join(dir, `${report.runId}.md`), 'utf8')
  for (const value of [report.runId, '示例板', 'abc123', 'cold', 'model-A', '128', 'geometry', '12 ms', 'read\\|board', '非制造验收']) assert.ok(md.includes(value), value)
  assert.match(md, /总耗时：未知/)
  assert.match(md, /可扣除等待：15 ms/)
  assert.match(md, /模型区间并集：未知/)
  assert.equal(md.match(/^\| \d+ \| 阶段/gm)?.length, 18)
  assert.match(md, /最慢调用[^]*plan[^]*inspect/)
  assert.match(md, /最慢步骤[^]*阶段2[^]*阶段1/)
  assert.doesNotMatch(md, /unfinished|undefined|null|NaN/)
  assert.equal(md.split('优化候选').at(-1).match(/^\d+\. /gm)?.length, 3)
})

test('rejects unsafe names, redacts failures, cleans temporary files and continues the queue', async t => {
  const root = await workspace(t)
  const dir = join(root, 'private-path')
  const output = createOutput(dir)
  const bad = snapshot(), good = snapshot()
  const warnings = []
  t.mock.method(console, 'warn', (...args) => warnings.push(args.join(' ')))
  await mkdir(join(dir, `${bad.runId}.json`), { recursive: true })
  for (const runId of ['../secret', '..\\secret', 'not-a-uuid']) output.publish({ ...bad, runId })
  output.publish(bad)
  output.publish(good)
  await output.flush()
  assert.deepEqual(await readdir(root), ['private-path'])
  assert.deepEqual((await readdir(dir)).sort(), [`${bad.runId}.json`, `${good.runId}.json`, `${good.runId}.md`].sort())
  assert.ok(warnings.length >= 2)
  assert.doesNotMatch(warnings.join(' '), /secret|private-path|示例板/)
})
