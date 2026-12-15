/** Local, best-effort publication of redacted RedPCB performance snapshots. */
import { randomUUID } from 'node:crypto'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i

function text(value) {
  return String(value ?? '未知').replace(/[\r\n]+/g, ' ').replace(/[\\|<>`[\]]/g, '\\$&')
}

function ms(value) {
  return Number.isFinite(value) ? `${Number(value.toFixed(2))} ms` : '未知'
}

function table(headers, rows) {
  const line = cells => `| ${cells.map(text).join(' | ')} |`
  return [line(headers), line(headers.map(() => '---')), ...rows.map(line)].join('\n')
}

function ranking(items, describe) {
  return items.slice(0, 5).map(item => `- ${describe(item)}`).join('\n') || '暂无已知耗时。'
}

function markdown(report) {
  const { metrics: m, steps } = report
  const calls = [
    ...m.modelRanking.map(call => ({ ...call, kind: '模型' })),
    ...m.toolRanking.map(call => ({ ...call, kind: '工具' })),
  ].filter(call => Number.isFinite(call.ms)).sort((a, b) => b.ms - a.ms)
  const slow = steps.filter(step => Number.isFinite(step.totalMs)).sort((a, b) => b.totalMs - a.totalMs)
  const callLabel = c => `${c.kind} ${text(c.name)}（${text(c.role)}，步骤 ${text(c.step)}）：${ms(c.ms)}${c.failed ? '，失败' : ''}`
  const stepLabel = s => `步骤 ${text(s.step)} ${text(s.label)}：${ms(s.totalMs)}`
  const groups = (label, stats) => Object.entries(stats ?? {}).map(([name, g]) =>
    [label, name, g.count, ms(g.ms), ms(g.avgMs), ms(g.maxMs), g.failedCount, g.unknownCount])
  const repeated = m.repeatedTools?.map(t => `${text(t.name)} × ${text(t.count)}`).join('、')
  return [
    '# RedPCB 性能报告',
    '> 仅用于性能分析，非制造验收。未知值不按零计算；并行或嵌套区间可能重叠，不能直接相加。',
    [
      `- 运行编号：${text(report.runId)}；场景：${text(report.scenario)}；状态：${text(report.status)}`,
      `- 开始时间：${text(report.startedAt)}；冷热状态：${text(report.temperature)}`,
      `- 主控：${text(report.controller)}；工程师：${text(report.engineer)}；模型：${text(report.models?.join('、') || null)}`,
      `- 宿主版本：${text(report.hostVersion)}；业务版本：${text(report.businessVersion)}；提交：${text(report.commit)}`,
    ].join('\n'),
    '## 耗时概览',
    [
      `- 总耗时：${ms(m.totalMs)}；已观测：${ms(m.observedMs)}；净耗时：${ms(m.netMs)}`,
      `- 可扣除等待：${ms(m.waitMs)}；等待区间并集：${ms(m.waitWallMs)}；未分类：${ms(m.unclassifiedMs)}`,
      `- 模型区间并集：${ms(m.modelWallMs)}；工具区间并集：${ms(m.toolWallMs)}`,
      `- 启动：${ms(m.launchMs)}；绑定：${ms(m.bindingMs)}；调度：${ms(m.scheduleMs)}；派发：${ms(m.dispatchMs)}；汇报：${ms(m.reportMs)}`,
      `- 工具：${text(m.toolCount)} 次，合计 ${ms(m.toolMs)}，平均 ${ms(m.toolAvgMs)}，最长 ${ms(m.toolMaxMs)}`,
      `- 外层工具失败：${text(m.toolFailedCount)}；结果未定：${text(m.toolUnknownCount)}；嵌套：${text(m.nestedToolCount)}；工具重试：${text(m.toolRetries)}；模型重试：${text(m.retries)}`,
      `- 全部 MCP（含嵌套）：${text(m.allMcp?.count)} 次，合计 ${ms(m.allMcp?.ms)}`,
      `- 重复工具：${repeated || (m.repeatedTools ? '无' : '未知')}`,
    ].join('\n'),
    '## 模型调用与令牌',
    table(['角色', '次数', '合计', '平均', '最长', '平均首字', '失败', '结果未定', '输入', '输出', '缓存读', '缓存写'],
      [['全部', m], ['主控', m.byRole?.controller], ['工程师', m.byRole?.engineer]].map(([role, r]) =>
        [role, r?.modelCount, ms(r?.modelMs), ms(r?.modelAvgMs), ms(r?.modelMaxMs), ms(r?.firstAvgMs),
          r?.modelFailedCount, r?.modelUnknownCount, r?.inputTokens, r?.outputTokens, r?.cacheReadTokens, r?.cacheWriteTokens])),
    '## 工具统计',
    table(['维度', '分组', '次数', '合计', '平均', '最长', '失败', '未知'],
      [...groups('外层', m.byCategory), ...groups('访问', m.byAccess), ...groups('内层', m.nestedByCategory)]),
    '## 步骤明细',
    table(['步骤', '名称', '模型次数', '模型耗时', '工具次数', '工具耗时', '等待', '总耗时', '状态', '方法'],
      steps.map(s => [s.step, s.label, s.modelCount, ms(s.modelMs), s.toolCount, ms(s.toolMs), ms(s.waitMs),
        ms(s.totalMs), s.status, s.methods?.join('、') || '—'])),
    '## 最慢调用', ranking(calls, callLabel),
    '## 最慢步骤', ranking(slow, stepLabel),
    '## 优化候选',
    '以下仅为排查建议，耗时排名不能确定关键路径。',
    [
      `1. ${slow.length ? stepLabel(slow[0]) : '步骤耗时未知'}。复测并区分执行与等待。`,
      `2. ${calls.length ? callLabel(calls[0]) : '调用耗时未知'}。核对输入规模与调用耗时的关系。`,
      repeated ? `3. 检查重复调用（${repeated}）中是否存在可合并的只读请求。` :
        `3. 等待 ${ms(m.waitMs)}。核对等待起止事件，区分人工确认与系统延迟。`,
    ].join('\n'),
  ].join('\n\n') + '\n'
}

async function replace(path, content) {
  const temp = `${path}.${randomUUID()}.tmp`
  try {
    await writeFile(temp, content, { flag: 'wx', mode: 0o600 })
    await rename(temp, path)
  } catch (error) {
    if (error.code !== 'EEXIST') await rm(temp, { force: true })
    throw error
  }
}

/**
 * @param {string} directory Local directory for one JSON and Markdown pair per UUID.
 * @returns A nonblocking publisher of immutable snapshots and a flush that waits for all writes.
 * Each file is replaced atomically; a failed pair can contain different revisions. Failures only warn.
 */
export function createOutput(directory) {
  const pending = new Map()
  let active
  async function drain() {
    for (const [id, report] of pending) {
      pending.delete(id)
      try {
        const base = join(directory, id)
        const md = markdown(report)
        await mkdir(directory, { recursive: true })
        await replace(`${base}.json`, JSON.stringify(report, null, 2) + '\n')
        await replace(`${base}.md`, md)
      } catch {
        console.warn('RedPCB 性能报告未完整写入，请检查报告目录权限和可用空间。')
      }
    }
    active = undefined
  }
  return {
    publish(report) {
      const id = report?.runId
      if (typeof id !== 'string' || !uuid.test(id)) {
        console.warn('RedPCB 性能报告已跳过，请检查运行编号是否为 UUID。')
        return
      }
      pending.set(id, report)
      active ??= Promise.resolve().then(drain)
    },
    async flush() {
      await active
    },
  }
}
