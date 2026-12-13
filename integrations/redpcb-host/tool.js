/** Register only for live PCB companion Agents; never accept routing data from tool arguments. */
export function registerDesignTool(ctx, inspectBoundDesign, isProjectChild = () => false, authorizeLocal, bindingState) {
  const sessionId = agent => {
    if (!agent || typeof agent.id !== 'string' || !/^rededa-[a-f0-9]{64}$/.test(agent.id)) return undefined
    if (ctx.agents.get(agent.id) !== agent || agent.session.id !== agent.id) return undefined
    if (agent.session.header.origin === 'subagent' && !isProjectChild(ctx, agent)) return undefined
    return agent.session.id
  }
  const definition = {
    name: 'pcb_current_design',
    description: 'Check which open RedPCB design this conversation is bound to. Use this when asked about the current or bound PCB design. Returns its verified file path and design name, or why the binding could not be verified.',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    output: {
      schema: { oneOf: [
        { type: 'object', additionalProperties: false, required: ['status', 'designPath', 'designName'], properties: {
          status: { type: 'string', const: 'verified' }, designPath: { type: 'string' }, designName: { type: 'string' },
        } },
        { type: 'object', additionalProperties: false, required: ['status', 'reason'], properties: {
          status: { type: 'string', const: 'unavailable' }, reason: { type: 'string' },
        } },
      ] },
      render: (_args, result) => [{ type: 'text', text: JSON.stringify(result) }],
    },
    presentCall: args => ({ card: 'generic', title: 'Inspect bound RedPCB design', kind: 'read', rawInput: args }),
    async execute(args, exec) {
      const id = sessionId(exec.agent)
      if (!id) return { status: 'unavailable', reason: 'unbound' }
      if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).length) {
        return { status: 'unavailable', reason: 'invalid_arguments' }
      }
      if (bindingState) {
        const info = bindingState(id)
        if (info?.status !== 'ready') return {status:'unavailable',reason:info?.reason ?? info?.status ?? 'unbound'}
      }
      const permitted = await authorizeLocal?.(exec, definition.name, {})
      if (typeof permitted !== 'function' || !permitted() || sessionId(exec.agent) !== id) return {status:'unavailable',reason:'not_approved'}
      return inspectBoundDesign(id, exec.signal, permitted)
    },
  }
  ctx.effect(() => ctx.tools.include({
    get: (name, scope) => name === definition.name && sessionId(scope) ? definition : undefined,
    getAll: scope => sessionId(scope) ? [definition] : [],
  }), 'redpcb: offer verified design inspection to companion sessions')
  return definition
}
