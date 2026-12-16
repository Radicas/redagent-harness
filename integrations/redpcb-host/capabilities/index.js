/** Expose trusted skill implementations through one native command on autonomous project children. */
import { checkComponentPlan } from '../runner/component-plan.js'
import { z } from 'zod'
import { drawRectangleOutline } from './draw-rectangle-outline.js'
import { coordinateExport } from './export-fpt-coordinates.js'
import { findComponent } from './find-component.js'
import { mergeCopper } from './merge-copper.js'
import { moveComponent } from './move-component.js'
import { rotateComponent } from './rotate-component.js'
import { openCapabilityRuntime, resolveMethods } from './runtime.js'
import { silkscreenCheck } from './silkscreen-check.js'
import { startEnvironment } from './start-environment.js'

/**
 * Mount trusted methods, with polling and overall execution budgets owned by the profile.
 * @param ctx - RedEDA host with native tools and storage.
 * @param options - enabled actions, editor catalog, profile settings and runtime services.
 * @returns the project write guard, controller status and tool identity checks.
 */
export async function registerCapabilities(ctx, { actions, capabilities, config, install, ...options }) {
  const methods = resolveMethods(actions, capabilities, [
    coordinateExport(install), drawRectangleOutline(actions.get('pcb-min-loop')), findComponent, mergeCopper,
    moveComponent, rotateComponent, silkscreenCheck, startEnvironment,
  ])
  const budget = z.strictObject({
    timeoutMs: z.int().positive().max(2_147_483_647).default(60_000),
    pollMs: z.int().positive().default(500),
  }).refine(value => value.pollMs < value.timeoutMs).parse(config ?? {})
  const runtime = await openCapabilityRuntime(ctx, { ...options, methods, ...budget })
  ctx.effect(() => () => runtime.close(), 'rededa: drain active capability calls before closing their checkpoints')
  const schemas = [...methods.values()].map(method => {
    const { $schema: _schema, ...input } = z.toJSONSchema(method.input, { target: 'draft-7' })
    return { ...input, description: `${method.id}: ${method.description}` }
  })
  const definition = {
    name: 'rededa_execute_capability',
    description: '自主模式下优先用此工具执行单项工程操作。verified 可继续。仅最小闭环可在 mocked 时记录缺口并继续。unknown 或 unverified 时以相同参数调用只做复核，禁止改用其他写入工具。',
    parameters: {
      type: 'object', required: ['skill', 'input'], additionalProperties: false,
      properties: { skill: { type: 'string', enum: [...methods.keys()] }, input: schemas.length === 1 ? schemas[0] : { anyOf: schemas } },
    },
    output: { schema: { type: 'object' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    presentCall: args => ({ card: 'generic', title: 'RedEDA capability', rawInput: args }),
    execute: runtime.invokeMethod,
  }
  const visible = agent => !!agent && methods.size > 0 && runtime.available(agent)
  ctx.effect(() => ctx.tools.include({
    get: (name, agent) => name === definition.name && visible(agent) ? definition : undefined,
    getAll: agent => visible(agent) ? [definition] : [],
  }), 'rededa: autonomous engineering capabilities')
  return {
    // Internal only: the caller supplies a real engineer execution context, never model-provided identity.
    previewComponent(request, exec) {
      const reject = reason => ({ status: 'blocked', reason, executable: false })
      if (!exec?.agent || !options.allowed(exec.agent)) return reject('not_authorized')
      if (!exec.toolStep || !exec.signal) return reject('missing_execution_context')
      if (exec.signal.aborted) return reject('cancelled')
      if (!options.bindings.currentSession(exec.agent.id)) return reject('binding_not_ready')
      const plan = checkComponentPlan(request, {
        authorized: true, methods, dependencies: new Set([findComponent.id, moveComponent.id, rotateComponent.id]),
      })
      if (plan.status !== 'validated') return reject(plan.reason)
      const reason = runtime.previewSteps(exec, plan.steps)
      if (reason) return reject(reason)
      return { status: 'previewed', executable: false, steps: plan.steps }
    },
    ...runtime,
    isDefinition: (agent, candidate) => candidate === definition && visible(agent),
  }
}
