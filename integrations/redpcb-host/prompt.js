/** Tell one engineering conversation which design its tools operate on, and what to do when they are unavailable. */
const section = 'redpcb:design-binding'
// Local endpoints and tool facts follow reusable instructions and precede tool guidance.
const order = 3100
const explanations = {
  unbound: 'no open editor matches this conversation',
  ambiguous: 'more than one open editor matches this design, so the host cannot choose one',
  disconnected: 'the editor stopped responding or was restarted',
  mismatch: 'the open editor answered for a different design',
  unsupported: 'the editor does not support the required MCP protocol',
  aborted: 'the host cancelled the check',
  tool_error: 'the editor reported an error for the last tool call',
}

function render(info) {
  const lines = ['This conversation is bound to one RedPCB design.']
  if (info.activeAction !== undefined) lines.push(info.activeAction ? `Current assigned action: ${info.activeAction}.` : 'No assigned action. Only verified read queries are available until the controller assigns an action.')
  if (info.designPath !== undefined) lines.push(`Design: ${info.designPath}`)
  if (info.status === 'ready' && info.autonomous) {
    lines.push('Autonomous access: use file and shell tools for this assignment and the available editor tools for this design, including operations outside the skill catalog.')
  }
  if (info.status === 'ready' && info.tools.length > 0) {
    lines.push(`Verified by the host. Tools available: ${info.tools.join(', ')}.`)
  } else if (info.status === 'ready' && info.totalTools > 0) {
    lines.push(`Verified by the host. No design tools are exposed to this conversation by policy (the editor offers ${info.totalTools}).`)
  } else if (info.status === 'ready') {
    lines.push('Verified by the host. The editor offers no tools.')
  } else if (info.status === 'connecting') {
    lines.push('Binding state: connecting. Design tools appear once the host verifies the editor.')
  } else {
    const reason = explanations[info.reason] ?? info.reason
    lines.push(`Binding state: unavailable (${reason}). Report this state instead of searching for the design yourself.`)
  }
  for (const item of info.capabilities ?? []) {
    const state = { available: '可用', not_offered: '当前编辑器未提供', excluded_by_policy: '当前宿主策略未开放', incompatible_schema: '参数与业务包不匹配', binding_not_ready: '绑定未就绪，不能判断工具是否可用' }[item.availability]
    lines.push(`${item.label} (${item.tool}): ${state}。${item.availability === 'available' ? item.report : '不要猜测工具名或使用旁路。'}`)
  }
  lines.push('The host verifies the design identity on every call; do not infer it from ports, window titles, or file names.')
  lines.push('Do not ask the user for the design path, MCP server, port, or tool choices. Use the available tools first; when none apply, report the state instead of guessing.')
  return lines.join('\n')
}

/**
 * Register the single session-resolved section that describes each bound design.
 * @param ctx - plugin context; the section is registered once and renders per Session.
 * @param options - bindings, authorized session resolver and managed project state lookup.
 */
export function registerBindingPrompt(ctx, { bindings, projectSessionId, projectOf }) {
  ctx.effect(() => ctx.systemPrompt.section({
    name: section,
    order,
    // One registration serves every Agent; text is empty for conversations outside this product binding.
    text: ({ session }) => {
      const id = session === undefined ? undefined : projectSessionId(session)
      if (id === undefined) return ''
      const project = session.header?.origin === 'subagent' ? projectOf?.(id) : undefined
      if (project) {
        const { phase, failureCode } = project.instance
        const retryBinding = phase === 'binding' || phase === 'failed' && failureCode === 'BINDING_NOT_READY'
        if (project.taskPhase === 'closed' || ['unknown', 'closing', 'closed', 'launching'].includes(phase)) {
          return 'The project instance is not available for editing. Stop and report its state; do not relaunch.'
        }
        if (retryBinding || phase === 'ready' && bindings.ensure(id).status !== 'ready') {
          const args = JSON.stringify({ action: project.assignment.action, path: project.designPath })
          return `Before a requested PCB operation, call rededa_project_instance with ${args} once to recheck the binding. Wait for ready and use the next step's tools. If unavailable, report the reason and stop. Never replay an earlier edit.`
        }
        if (phase !== 'ready') return 'The project instance is not ready. Follow the assigned instance instructions before editing.'
      } else bindings.ensure(id)
      const info = bindings.describe(id)
      if (info === undefined) return ''
      const text = render(info)
      return session.header?.origin === 'subagent'
        ? `${text}\nFor a requested PCB edit, invoke the available bound operation directly once without a controller round trip. Wait for its result; do not request broader permissions or repeat an unknown outcome.\n${project?.assignment.scenario === 'circuit-evidence' ? '本任务为只读电路分析。先读取相关 skill，再基于快照取证。最终报告由 Host 输出，连接以外的解释均为未核验推断；不要把同网理解为功能、方向、串联、归属或布局要求。' : reportInstruction}`
        : text
    },
    retirement: 'The earlier RedPCB design binding no longer applies.',
  }), 'redpcb: describe the verified design binding to its own conversation')
}

const reportInstruction = '只写一次最终答复，不用 send_message 汇报结果。首行以“摘要：”开头，240 字以内写明模拟或实机、结论、异常、未核验项和待决事项，换行保留完整证据。Host 将委派摘要自动交给主控，用户直问只在本会话回答。仅委派途中确需联系主控时，消息以【进度】【求助】【异常】【确认】之一开头；用户确认仍用 rededa_ask_user。'
