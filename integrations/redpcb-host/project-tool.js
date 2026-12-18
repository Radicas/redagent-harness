/** Controller-only parsing and assignment for RedEDA project children. */
import { win32 as path } from 'node:path'
import { rededaMode } from './approval.js'
import { prepareMinLoop } from './min-loop.js'

const drive = /^[a-z]:[\\/]/iu
const reserved = /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/iu
const toolName = 'rededa_project'
function invalid() { throw new RangeError('Expected a local Windows .rpcb file path.') }
function segment(value) {
  if (!value || value.length > 255 || /[\u0000-\u001f<>:"|?*\\/]/u.test(value) || /[. ]$/u.test(value) || reserved.test(value)) invalid()
}

function pathParts(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 32767 || /^[\\/]/u.test(value)
    || (/^[a-z]:/iu.test(value) && !drive.test(value))) invalid()
  const rest = drive.test(value) ? value.slice(3) : value
  for (const part of rest.split(/[\\/]/u)) if (part && part !== '.' && part !== '..') segment(part)
}

/** Validate a host-supplied business brief; it travels to the child as plain text, never as a path. */
export function projectBrief(value) {
  if (value === undefined) return undefined
  if (typeof value !== 'string') invalid()
  const text = value.trim()
  if (text.length === 0 || text.length > 4000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(text)) invalid()
  return text
}

/** Resolve model input against the invoking Session's effective cwd. Never fall back to process.cwd(). */
export function resolveProjectPath(cwd, args) {
  if (typeof cwd !== 'string' || !drive.test(cwd)) invalid()
  pathParts(cwd)
  if (!args || typeof args !== 'object' || Array.isArray(args) || !['create', 'open'].includes(args.action)
    || Object.keys(args).some(key => !['action', 'name', 'directory', 'path'].includes(key))) invalid()
  if (Object.hasOwn(args, 'path')) {
    if (Object.hasOwn(args, 'name') || Object.hasOwn(args, 'directory')) invalid()
    pathParts(args.path)
    if (!/\.rpcb$/iu.test(args.path) || !path.basename(args.path).slice(0, -5)) invalid()
    return path.resolve(cwd, args.path)
  }
  if (typeof args.name !== 'string') invalid()
  segment(args.name)
  const ext = path.extname(args.name)
  if (ext && ext.toLowerCase() !== '.rpcb') invalid()
  if (args.name.toLowerCase() === '.rpcb') invalid()
  const filename = ext ? args.name : `${args.name}.rpcb`
  segment(filename)
  if (Object.hasOwn(args, 'directory')) pathParts(args.directory)
  return path.resolve(cwd, args.directory ?? '.', filename)
}

function isMain(ctx, agent) {
  return agent && typeof agent.id === 'string' && !agent.id.startsWith('rededa-') && ctx.agents.get(agent.id) === agent
    && agent.session?.id === agent.id && agent.session.header && agent.session.header.origin == null && !agent.session.header.parentSession
}

function assignmentOf(args) {
  const assignment = args.action === 'circuit-evidence' ? { action: 'open', scenario: 'circuit-evidence' } : { action: args.action }
  for (const [input, field] of [['task', 'objective'], ['background', 'background'], ['constraints', 'constraints'], ['acceptance', 'acceptance']]) {
    const value = projectBrief(args[input])
    if (value !== undefined) assignment[field] = value
  }
  if (args.unresolvedQuestions !== undefined) {
    if (!Array.isArray(args.unresolvedQuestions) || args.unresolvedQuestions.length > 20) invalid()
    assignment.unresolvedQuestions = args.unresolvedQuestions.map(value => {
      if (typeof value !== 'string') invalid()
      return projectBrief(value)
    })
  }
  return assignment
}

const result = (phase, reason, fields = {}) => ({ status: 'unavailable', phase, reason, ...fields })
const properties = {
  action: { type: 'string', enum: ['create', 'open', 'circuit-evidence'], description: 'Create a new design, open an existing design, or use circuit-evidence for read-only circuit analysis with a host-checked final report.' },
  path: { type: 'string', description: 'Complete .rpcb file path, absolute or relative to this controller Session current directory. Use instead of name and directory.' },
  name: { type: 'string', description: 'File name, optionally ending in .rpcb. Use instead of path.' },
  names: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 2, description: 'Two distinct file names for one explicit two-board request. Use with action and optional directory, instead of name or path.' },
  directory: { type: 'string', description: 'Existing local directory for name. An absolute path or a path relative to the controller Session current directory.' },
  task: { type: 'string', description: 'The user-stated engineering objective. Omit when the user has not stated one; never invent it.' },
  background: { type: 'string', description: 'Relevant user-provided project context that the project Agent must retain.' },
  constraints: { type: 'string', description: 'User-stated limits or required methods for the assignment.' },
  acceptance: { type: 'string', description: 'User-stated acceptance criteria for the assignment.' },
  unresolvedQuestions: { type: 'array', maxItems: 20, items: { type: 'string' }, description: 'Known unresolved engineering questions, without asking for host-owned paths or tool details.' },
}

/** Register assignment only on a live top-level controller; native RedEDA work belongs to the child. */
export function registerProjectTool(ctx, { attach, minLoop }) {
  const inFlight = new Set()
  const inputs = minLoop ? {
    ...properties,
    action: { type: 'string', enum: ['create', 'open', 'circuit-evidence', 'pcb-min-loop'], description: 'For 最小闭环 use pcb-min-loop with only netlist. For read-only circuit analysis use circuit-evidence. For other designs use create or open.' },
    netlist: { type: 'string', description: 'Absolute input netlist for pcb-min-loop. The host selects a fresh test board, outputs and scenario defaults.' },
  } : properties
  const definition = {
    name: toolName,
    description: 'Create or resume one durable RedEDA project Agent and give it the complete assignment. The project Agent, not this controller, launches and owns the editor. Use one call per user request; do not use another tool to launch RedEDA.',
    parameters: { type: 'object', additionalProperties: false, properties: inputs, required: ['action'] },
    output: { schema: { type: 'object' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    presentCall: args => ({ card: 'generic', title: 'Assign RedEDA project', rawInput: args }),
    async execute(args, exec) {
      const { agent, signal } = exec
      if (!isMain(ctx, agent)) return result('validate', 'not_controller')
      const pair = args && Object.hasOwn(args, 'names')
      const smoke = args?.action === 'pcb-min-loop'
      let paths, assignment
      try {
        const cwd = ctx.workingDirectory.get(agent.session)
        const pathKeys = ['action', 'name', 'directory', 'path']
        assignment = assignmentOf(args)
        if (smoke) {
          if (!minLoop || Object.keys(args).some(key => key !== 'action' && key !== 'netlist')) invalid()
          pathParts(args.netlist)
          if (!drive.test(args.netlist) || args.netlist.length > 3200 || !/\.(?:net|tel|txt|asc)$/iu.test(args.netlist)) invalid()
          if (rededaMode(ctx, agent.session) !== 'rededa-autonomous') {
            return result('validate', 'autonomous_required', { nextStep: '请在主控选择自主模式后再执行最小闭环。' })
          }
          const prepared = await prepareMinLoop(path.normalize(args.netlist), minLoop, signal)
          if (prepared.status !== 'prepared') return prepared
          paths = [prepared.designPath]
          assignment = prepared.assignment
        } else if (pair) {
          const allowed = new Set(['action', 'names', 'directory', 'task', 'background', 'constraints', 'acceptance', 'unresolvedQuestions'])
          if (!Array.isArray(args.names) || args.names.length !== 2 || Object.keys(args).some(key => !allowed.has(key))) invalid()
          paths = args.names.map(name => resolveProjectPath(cwd, { action: assignment.action, name,
            ...(Object.hasOwn(args, 'directory') ? { directory: args.directory } : {}) }))
          if (paths[0].toLowerCase() === paths[1].toLowerCase()) invalid()
        } else {
          const pathArgs = Object.fromEntries(pathKeys.filter(key => Object.hasOwn(args, key)).map(key => [key, args[key]]))
          const allowed = new Set([...pathKeys, 'task', 'background', 'constraints', 'acceptance', 'unresolvedQuestions'])
          if (Object.keys(args).some(key => !allowed.has(key))) invalid()
          paths = [resolveProjectPath(cwd, { ...pathArgs, action: assignment.action })]
        }
      } catch { return result('validate', signal.aborted ? 'cancelled' : 'invalid_path_or_arguments') }
      const assign = async designPath => {
        const pathKey = designPath.toLowerCase()
        if (inFlight.has(pathKey)) return result('assign', 'project_busy', { designPath })
        inFlight.add(pathKey)
        try {
          signal.throwIfAborted()
          const child = await attach({ ctx, agent, designPath, signal, assignment, reportToController: smoke })
          if (child.status !== 'assigned' || child.mode !== 'child' || !child.workspaceId || !child.sessionId
            || child.parentSessionId !== agent.id) return result('assign', child.reason ?? 'assignment_not_verified', { designPath })
          return { ...child, status: 'assigned', designPath }
        } catch {
          return result('assign', signal.aborted ? 'cancelled' : 'handoff_unavailable', { designPath })
        } finally {
          inFlight.delete(pathKey)
        }
      }
      if (!pair) return await assign(paths[0])
      const projects = []
      for (const designPath of paths) projects.push(await assign(designPath))
      const successes = projects.filter(project => project.status === 'assigned').length
      return { status: successes === 2 ? 'assigned' : successes === 1 ? 'partial' : 'unavailable', projects }
    },
  }
  ctx.effect(() => ctx.tools.include({
    get: (name, scope) => name === toolName && isMain(ctx, scope) ? definition : undefined,
    getAll: scope => isMain(ctx, scope) ? [definition] : [],
  }), 'rededa: controller project assignment')
}
