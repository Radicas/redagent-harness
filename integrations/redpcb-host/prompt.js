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
 * @param bindings - design bindings keyed by Session id.
 * @param projectSessionId - resolves the bound Session id, or undefined for every other conversation.
 */
export function registerBindingPrompt(ctx, { bindings, projectSessionId }) {
  ctx.effect(() => ctx.systemPrompt.section({
    name: section,
    order,
    // One registration serves every Agent; text is empty for conversations outside this product binding.
    text: ({ session }) => {
      const id = session === undefined ? undefined : projectSessionId(session)
      if (id === undefined) return ''
      bindings.ensure(id)
      const info = bindings.describe(id)
      if (info === undefined) return ''
      const text = render(info)
      return session.header?.origin === 'subagent'
        ? `${text}\nFor a requested PCB edit, invoke the available bound operation directly once without a controller round trip. Wait for its result; do not request broader permissions or repeat an unknown outcome.`
        : text
    },
    retirement: 'The earlier RedPCB design binding no longer applies.',
  }), 'redpcb: describe the verified design binding to its own conversation')
}
