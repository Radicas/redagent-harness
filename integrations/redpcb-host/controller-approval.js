/** One controller turn owns the GUI approval; the originating child invocation owns the write. */
import { approveOnce } from './approval.js'

export const decisionTool = 'rededa_approve_write'

/** Notify the verified controller and hold this child tool call open until the decision is consumed. */
export async function requestDelegatedWrite(ctx, store, parent, exec, tool, details) {
  const fields = { ...details, child: exec.agent, parent, tool }
  const lifetime = new AbortController()
  const signal = AbortSignal.any([exec.signal, lifetime.signal])
  const pending = store.prepare(fields, signal)
  if (pending.status !== 'approval_required') return false
  try {
    const notice = `PCB 工程师正在等待本次写入审批。请调用 ${decisionTool}，proposalId=${pending.proposalId}，由用户核对宿主记录的工程和参数。请勿让工程师重新发起写入。`
    await ctx.get('subagents').sendMessage(exec.agent, parent.id, [{ type: 'text', text: notice }], { signal })
    if (!await store.waitForDecision(pending.proposalId, exec.agent, signal)) return false
    return store.consume(pending.proposalId, fields).status === 'authorized'
  } catch (error) {
    // Failed delivery or loss of the live controller leaves the editor untouched.
    return false
  } finally { lifetime.abort() }
}

/** Register an approval presenter on controllers only. No model-provided design or operation is accepted here. */
export function registerControllerApproval(ctx, store) {
  const root = agent => agent?.session?.header && ctx.agents.get(agent.id) === agent && agent.session.id === agent.id
    && !agent.id.startsWith('rededa-') && agent.session.header.origin === undefined && agent.session.header.parentSession === undefined
  const definition = {
    name: decisionTool,
    description: 'Present the pending PCB engineer write to the user for a single decision. Use the proposal ID in the engineer notification. Approval is not evidence that the design was changed.',
    parameters: { type: 'object', properties: { proposalId: { type: 'string' } }, additionalProperties: false, required: ['proposalId'] },
    output: { schema: { type: 'object' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    async execute({ proposalId }, exec) {
      if (!root(exec.agent)) return { status: 'unavailable', reason: 'not_controller' }
      return store.approve(exec.agent, proposalId, async proposal => {
        const reason = `工程：${proposal.designPath}\n工程师：${proposal.child.id}\n操作：${proposal.tool}\n本次参数：${JSON.stringify(proposal.args)}\n仅限该工程师的这一次调用。`
        return approveOnce(ctx, { ...exec, signal: AbortSignal.any([exec.signal, proposal.signal]) }, decisionTool, reason)
      })
    },
  }
  ctx.effect(() => ctx.tools.include({ get: (name, agent) => name === decisionTool && root(agent) ? definition : undefined,
    getAll: agent => root(agent) ? [definition] : [] }), 'rededa: review a pending write on its controller')
}
