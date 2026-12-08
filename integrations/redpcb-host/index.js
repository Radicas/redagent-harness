/** Profile-local Host plugin for read-only RedPCB companion sessions. */
import { inspectBoundDesign } from './adapter.js'
import { registerDesignTool } from './tool.js'

export const name = 'redagent-redpcb-host'
export const inject = ['tools', 'agents']

/** Mount the design tool without changing presets, global MCP servers, or other profiles. */
export function apply(ctx) {
  registerDesignTool(ctx, inspectBoundDesign)
}
