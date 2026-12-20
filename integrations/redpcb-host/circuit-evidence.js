/** Host-owned answer checking for explicitly assigned read-only circuit analysis. */
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'

const toolName = 'rededa_submit_circuit_report'
const topics = ['function', 'peripherals', 'interfaces', 'clock', 'power', 'repeats', 'ownership', 'layout']
const labels = { function: '功能', peripherals: '外围器件', interfaces: '接口', clock: '时钟', power: '供电', repeats: '重复结构', ownership: '器件归属', layout: '布局要求' }
const input = z.strictObject({
  snapshotId: z.uuid(), claims: z.array(z.unknown()).max(32),
  hypotheses: z.array(z.strictObject({ topic: z.enum(topics), text: z.string().trim().min(1).max(600) })).max(8),
})
const code = value => '`' + String(value).replaceAll('`', '｀').replaceAll('\n', ' ').replaceAll('\r', ' ').replaceAll('<', '&lt;').replaceAll('>', '&gt;') + '`'

/**
 * Render checked connections and explicitly unverified model interpretations.
 * @param report - Snapshot report produced by the trusted capability runtime.
 * @param hypotheses - Model interpretations presented as unverified quoted data.
 * @returns Host-generated text with capture metadata and verification limits.
 */
export function renderCircuitReport(report, hypotheses) {
  const counts = Object.fromEntries(['supported', 'rejected', 'unverified'].map(key => [key, report.items.filter(item => item.assessment === key).length]))
  const lines = [
    `摘要：Host 已核对历史快照中的连接。支持 ${counts.supported} 项，拒绝 ${counts.rejected} 项，未核验 ${counts.unverified} 项。电路功能与布局仍待工程资料确认。`,
    '', `本报告由 Host 生成。快照 ${code(report.snapshotId)}，采集于 ${code(report.capturedAt)}，采集过程非原子操作。`,
    '支持仅指 module_incidence_only 范围内的网络关系。功能、信号方向、串联关系、电容归属和布局要求均未核验。', '',
  ]
  if (!report.items.length) lines.push('未提交连接，不能据此认定电路理解任务已完成。')
  for (const item of report.items) {
    const relation = item.refdes === undefined ? '格式不完整的连接' : [item.refdes, item.net, item.peer, ...(item.viaNet ? [item.viaNet, item.other] : [])].map(code).join(' — ')
    const status = { supported: '连接支持', rejected: '连接拒绝', unverified: '连接未核验' }[item.assessment]
    lines.push(`- ${status} ${relation}${item.reason ? `（${code(item.reason)}）` : ''}`)
  }
  lines.push('', '以下内容为模型提出的未核验推断，引用连接也不能确认其工程含义。')
  for (const hypothesis of hypotheses) lines.push(`- ${labels[hypothesis.topic]}的未核验推断 ${code(hypothesis.text)}`)
  const missing = topics.filter(topic => !hypotheses.some(item => item.topic === topic))
  if (missing.length) lines.push(`未提交解释的项目包括${missing.map(topic => labels[topic]).join('、')}。`)
  return lines.join('\n')
}

function* textChunks(text, index) {
  yield { type: 'block-start', index, blockType: 'text' }
  yield { type: 'text-delta', index, text }
  yield { type: 'block-end', index, block: { type: 'text', text } }
}

/**
 * Mount read-only dispatch and final reports on the tool and streaming hooks.
 * @param ctx - Host tools, agents and streaming runtime.
 * @param options - Live ownership, editor binding and checked capability operations.
 * @returns Tool identity check for dispatch authorization.
 */
export function registerCircuitEvidence(ctx, { projectState, bindings, runtime, verified, isAssigned }) {
  const turns = new WeakMap()
  const staged = new WeakMap()
  const assigned = agent => !!agent && isAssigned(agent) && projectState.project(agent.id)?.assignment.scenario === 'circuit-evidence'
  const current = agent => assigned(agent) && verified(agent) && runtime.available(agent)
  ctx.on('agent/pre-step', async (event, next) => {
    const decision = await next()
    if (decision.kind === 'reject' || !assigned(event.agent)) return decision
    const assignment = JSON.stringify(projectState.project(event.agent.id).assignment)
    const previous = turns.get(event.agent)
    if (!previous || previous.turn !== event.turn || previous.assignment !== assignment || event.messages.length) {
      const direct = previous?.turn !== event.turn && event.messages.length > 0
        && event.messages.every(message => message.source?.kind === 'user')
      turns.set(event.agent, { turn: event.turn, assignment, direct })
    }
    return decision
  })
  const { $schema: _schema, ...parameters } = z.toJSONSchema(input, { target: 'draft-7' })
  const definition = {
    name: toolName,
    description: '电路分析结束时调用。提交 snapshotId、最多32条关键连接 claims 和最多8条 hypotheses（topic、text）。连接只含 refdes、peer、net 及成对 viaNet、other。Host 独立核验，格式错误保留为未核验。hypotheses 永远标为未核验，不接受模型 verdict。报告后 Host 生成最终答复，不再请求模型改写。空连接不会算作理解成功。',
    parameters, query: true,
    output: { schema: { type: 'object' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    presentCall: args => ({ card: 'generic', title: '电路连接报告核验', rawInput: args }),
    async execute(args, exec) {
      const parsed = input.safeParse(args)
      const state = turns.get(exec.agent)
      if (!parsed.success || !state || !current(exec.agent)) return { status: 'blocked', reason: 'report_not_available' }
      const binding = bindings.currentSession(exec.agent.id)
      const report = await runtime.checkCircuitReport(parsed.data.snapshotId, parsed.data.claims, exec)
      if (report.status !== 'reviewed') return report
      if (exec.signal.aborted || turns.get(exec.agent) !== state || !current(exec.agent)
        || state.assignment !== JSON.stringify(projectState.project(exec.agent.id).assignment)
        || bindings.currentSession(exec.agent.id) !== binding) return { status: 'blocked', reason: 'report_context_changed' }
      const checked = { ...report, hypotheses: parsed.data.hypotheses, functionVerified: false, answerComplete: false }
      staged.set(exec, { state, binding, report: checked, text: renderCircuitReport(checked, checked.hypotheses) })
      return checked
    },
  }
  ctx.on('tools/result', (exec, result) => {
    const entry = staged.get(exec)
    staged.delete(exec)
    if (entry && !result.isError && isDeepStrictEqual(result.value, entry.report)
      && turns.get(exec.agent) === entry.state) entry.state.ready = entry
  })
  ctx.tools.guard(exec => {
    if (!assigned(exec.agent)) return
    if (turns.get(exec.agent)?.ready) return '本轮已提交连接报告，请等待 Host 输出结果。'
    if (exec.definition === definition && current(exec.agent)) return
    if (exec.name === 'rededa_execute_capability' && exec.arguments?.skill === 'project-snapshot') return
    if (exec.name === 'rededa_project_instance' && exec.arguments?.action === 'open') return
    if (['rededa_list_skills', 'rededa_read_skill', 'rededa_ask_user', 'pcb_current_design', 'todo_write'].includes(exec.name)) return
    if (exec.name.startsWith('mcp__pcb__') && exec.definition?.query === true) return
    return '本任务为电路证据只读分析，请使用快照查询和报告工具。'
  })
  ctx.effect(() => ctx.tools.include({
    get: (name, agent) => name === toolName && current(agent) ? definition : undefined,
    getAll: agent => current(agent) ? [definition] : [],
  }), 'rededa: circuit evidence submission')
  ctx.on('llm/stream', async function* (request, next) {
    const agent = request.sessionId && ctx.agents.get(request.sessionId)
    if (!assigned(agent) || request.purpose !== undefined) { yield* next(); return }
    const state = turns.get(agent)
    const ready = state?.ready
    if (ready && current(agent) && state.assignment === JSON.stringify(projectState.project(agent.id).assignment)
      && ready.binding === bindings.currentSession(agent.id)) {
      yield* textChunks(ready.text, 0)
      yield { type: 'finish', reason: { kind: 'stop' } }
      return
    }
    if (state?.direct && !ready) {
      yield* next()
      return
    }
    let tools = false
    let lastIndex = -1
    for await (const chunk of next()) {
      if ('index' in chunk) lastIndex = Math.max(lastIndex, chunk.index)
      if (chunk.type === 'text-delta' || chunk.type === 'block-start' && chunk.blockType === 'text'
        || chunk.type === 'block-end' && chunk.block.type === 'text') continue
      if (chunk.type === 'tool-call-delta' || chunk.type === 'block-end' && chunk.block.type === 'tool-call') tools = true
      if (chunk.type === 'finish') {
        if (!tools && chunk.reason.kind === 'stop') yield* textChunks('摘要：未获得本轮有效的 Host 连接核验报告。电路分析结果未验收，请查看查询或提交失败原因。', lastIndex + 1)
        yield { type: 'finish', reason: chunk.reason }
      } else yield chunk
    }
  })
  return { isDefinition: (agent, candidate) => candidate === definition && current(agent) }
}
