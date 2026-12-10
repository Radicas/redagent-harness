/** Expose the bound design's MCP tools only to the conversation that owns the verified connection. */
/**
 * @param ctx - plugin context whose tool registry receives the provider.
 * @param bindings - design bindings keyed by Session id.
 * @param projectSessionId - resolves the bound Session id for a tool-asking Agent, or undefined.
 */
export function registerMcpTools(ctx, { bindings, projectSessionId }) {
  const visible = scope => {
    const id = scope === undefined ? undefined : projectSessionId(scope)
    return id === undefined ? [] : bindings.ensure(id).definitions
  }
  ctx.effect(() => ctx.tools.include({
    // Names outside the bridged MCP namespace never start a design connection.
    get: (name, scope) => name.startsWith('mcp__') ? visible(scope).find(tool => tool.name === name) : undefined,
    getAll: scope => visible(scope),
  }), 'redpcb: design MCP tools for the bound conversation')
}
