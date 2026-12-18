/** Expose trusted skill implementations through one native command on autonomous project children. */
import { checkComponentPlan } from '../runner/component-plan.js'
import { simulateComponent } from '../runner/simulation.js'
import { z } from 'zod'
import { drawRectangleOutline } from './draw-rectangle-outline.js'
import { coordinateExport } from './export-fpt-coordinates.js'
import { findComponent } from './find-component.js'
import { layoutOverview } from './layout-overview.js'
import { mergeCopper } from './merge-copper.js'
import { moveComponent } from './move-component.js'
import { submitEvidence } from './evidence-submission.js'
import { projectSnapshot } from './project-snapshot.js'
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
export async function registerCapabilities(ctx, { actions, capabilities, config, install, enableSimulation = false, snapshot = projectSnapshot(), ...options }) {
  const methods = resolveMethods(actions, capabilities, [
    coordinateExport(install), drawRectangleOutline(actions.get('pcb-min-loop')), findComponent, layoutOverview, mergeCopper,
    moveComponent, snapshot, rotateComponent, silkscreenCheck, startEnvironment,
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
  function previewComponent(request, exec) {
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
  }
  const { $schema: _schema, ...parameters } = z.toJSONSchema(moveComponent.input.extend({
    angle_deg: rotateComponent.input.shape.angle_deg,
  }), { target: 'draft-7' })
  const preview = {
    name: 'rededa_preview_component_plan',
    description: '仅在要求预览或检查计划时使用。按位号、带单位的相对位移和相对角度预览查找、移动、原地旋转、独立复核。只检查当前工程绑定、工具和参数，不查询器件、不执行、不授权写入。预览后停止，不自动执行。',
    parameters, output: definition.output,
    presentCall: args => ({ card: 'generic', title: 'RedEDA 器件计划预览（只读）', rawInput: args }),
    execute: async (args, exec) => previewComponent(args, exec),
  }
  const visible = agent => !!agent && methods.size > 0 && runtime.available(agent)
  const componentMethods = [findComponent, moveComponent, rotateComponent].every(method => methods.has(method.id))
  const canPreview = agent => !!agent && options.allowed(agent) && !!options.bindings.currentSession(agent.id)
    && componentMethods && visible(agent)
  const canSimulate = agent => enableSimulation === true && componentMethods && runtime.simulationAvailable(agent)
  const simulation = {
    name: 'rededa_simulate_component_plan',
    description: '仅在明确要求模拟执行时使用。每次在独立内存板上查找、移动、旋转并复核虚拟 U1；不读写实际设计。报告须标明模拟，禁止改用真实工具补做。仅预览请用 rededa_preview_component_plan。',
    parameters, output: definition.output,
    presentCall: args => ({ card: 'generic', title: 'Runner 模拟执行（虚拟 U1）', rawInput: args }),
    async execute(request, exec) {
      const deny = reason => ({ simulated: true, status: 'blocked', reason })
      if (!canSimulate(exec.agent) || !exec.toolStep?.declares(simulation)) return deny('not_authorized')
      if (exec.signal.aborted) return deny('cancelled')
      return simulateComponent(request, exec.signal)
    },
  }
  ctx.effect(() => ctx.tools.include({
    get: (name, agent) => name === simulation.name && canSimulate(agent) ? simulation
      : name === preview.name && canPreview(agent) ? preview
      : name === definition.name && visible(agent) ? definition : undefined,
    getAll(agent) {
      const tools = visible(agent) ? [definition] : []
      if (canPreview(agent)) tools.push(preview)
      if (canSimulate(agent)) tools.push(simulation)
      return tools
    },
  }), 'rededa: autonomous engineering capabilities')
  return {
    ...runtime, previewComponent,
    checkCircuitReport: (snapshotId, claims, exec) => submitEvidence({
      input: snapshot.input,
      query: request => runtime.invokeMethod({ skill: snapshot.id, input: request }, exec),
    }, snapshotId, claims),
    isDefinition: (agent, candidate) => candidate === simulation ? canSimulate(agent)
      : candidate === preview ? canPreview(agent) : candidate === definition && visible(agent),
  }
}
