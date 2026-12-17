/** Child-owned RedEDA instance launch, exact-document verification, and binding readiness. */
import { lstat, stat } from 'node:fs/promises'
import { win32 as path } from 'node:path'
import { executionId, rededaDesignIdentity } from './identity.mjs'

const toolName = 'rededa_project_instance'
const pathKey = value => path.normalize(value).replaceAll('\\', '/').toLowerCase()
const unavailable = (phase, reason, fields = {}) => ({ status: 'unavailable', phase, reason, ...fields })
const failureCode = reason => String(reason ?? 'UNKNOWN_FAILURE').replace(/[^a-z0-9]+/giu, '_').replace(/^_+|_+$/gu, '').toUpperCase().slice(0, 128) || 'UNKNOWN_FAILURE'

async function pathInfo(read, target) {
  try { return await read(target) } catch (error) { if (error?.code === 'ENOENT') return undefined; throw error }
}

async function recordFailure(projectState, projectId, reason, unknown = false) {
  await projectState.setInstance(projectId, { phase: unknown ? 'unknown' : 'failed', failureCode: unknown ? 'OUTCOME_UNKNOWN' : failureCode(reason) })
}

function workspaceMatches(ctx, agent, identity) {
  const workspace = ctx.workingDirectory.get(agent.session)
  return typeof workspace === 'string' && typeof agent.session.header.cwd === 'string'
    && pathKey(workspace) === pathKey(identity.cwd) && pathKey(agent.session.header.cwd) === pathKey(identity.cwd)
}

/** Register the native instance tool only for the exact managed project child. */
export function registerProjectInstanceTool(ctx, {
  projectState,
  isManagedChild,
  launch,
  reserve,
  awaitBinding,
  timings,
  platform = process.platform,
  statPath = stat,
  lstatPath = lstat,
  matchesWorkspace = (agent, identity) => workspaceMatches(ctx, agent, identity),
}) {
  const inFlight = new Set()
  const bind = (id, signal) => timings ? timings.measure(id, 'binding', () => awaitBinding(id, signal)) : awaitBinding(id, signal)
  const definition = {
    name: toolName,
    description: 'Start or reuse the assigned RedEDA editor and verify the exact design. Call this first with the original assignment action and path, including on resume. Keep create for a created project even when the file exists: a ready instance only rechecks its binding. Never retry an outcome_unknown result.',
    parameters: { type: 'object', additionalProperties: false, required: ['action', 'path'], properties: {
      action: { type: 'string', enum: ['create', 'open'] },
      path: { type: 'string', description: 'Exact design path from the host assignment.' },
    } },
    output: { schema: { type: 'object' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    presentCall: args => ({ card: 'generic', title: 'Start assigned RedEDA project', rawInput: args }),
    async execute(args, exec) {
      const { agent, signal } = exec
      if (!isManagedChild(agent)) return unavailable('validate', 'not_project_agent')
      if (!args || typeof args !== 'object' || Array.isArray(args) || !['create', 'open'].includes(args.action)
        || typeof args.path !== 'string' || Object.keys(args).some(key => !['action', 'path'].includes(key))) {
        return unavailable('validate', 'invalid_request')
      }
      let identity
      try { identity = await rededaDesignIdentity(args.path) } catch { return unavailable('validate', 'invalid_path') }
      if (identity.id !== agent.id && (projectState.designIdOf(agent.id) !== identity.id
        || executionId(identity.id, agent.session.header.parentSession) !== agent.id)) {
        return unavailable('validate', 'design_identity_mismatch')
      }
      if (!matchesWorkspace(agent, identity)) {
        return unavailable('validate', 'workspace_mismatch')
      }
      if (platform !== 'win32') return unavailable('validate', 'unsupported_platform')
      if (ctx.sandboxPolicy.resolve({ session: agent.session }).mode !== 'danger-full-access') {
        return unavailable('validate', 'permission_required', { nextStep: 'Use a project Agent with the RedEDA full-access sandbox. Do not launch the editor another way.' })
      }
      const project = projectState.project(agent.id)
      if (!project || project.assignment.action !== args.action || pathKey(project.designPath) !== pathKey(args.path)) {
        return unavailable('validate', 'assignment_mismatch')
      }
      if (!projectState.verifyOwnership({ projectId: agent.id, childSessionId: agent.id,
        controllerSessionId: agent.session.header.parentSession, designPath: args.path, workspacePath: identity.cwd })) {
        return unavailable('validate', 'ownership_mismatch')
      }
      if (project.instance.phase === 'unknown') {
        return unavailable('recover', 'outcome_unknown', { designPath: args.path,
          nextStep: 'Inspect the editor and target file, then use project recovery controls. Do not call this launch tool again.' })
      }
      if (project.instance.phase === 'closed' || project.taskPhase === 'closed') return unavailable('validate', 'project_closed')
      if (project.instance.phase === 'launching') {
        await recordFailure(projectState, agent.id, 'OUTCOME_UNKNOWN', true)
        return unavailable('recover', 'outcome_unknown', { designPath: args.path,
          nextStep: 'The previous launch did not finish recording an outcome. Inspect the editor and target file before using project recovery controls.' })
      }
      if (inFlight.has(agent.id)) return unavailable('launch', 'project_busy', { designPath: args.path })
      inFlight.add(agent.id)
      let release
      let launchStarted = false
      let launchVerified = false
      try {
        signal.throwIfAborted()
        if (project.instance.phase === 'ready' || project.instance.phase === 'binding'
          || project.instance.phase === 'failed' && project.instance.failureCode === 'BINDING_NOT_READY') {
          if (['assigned', 'paused', 'interrupted'].includes(project.taskPhase)) await projectState.setTaskPhase(agent.id, 'working')
          if (project.instance.phase !== 'ready') await projectState.setInstance(agent.id, { phase: 'binding' })
          let bound
          try { bound = await bind(agent.id, signal) } catch {
            await recordFailure(projectState, agent.id, 'BINDING_NOT_READY')
            return unavailable('binding', signal.aborted ? 'cancelled' : 'binding_unavailable', { designPath: args.path,
              nextStep: 'Keep the editor open and retry binding through this same tool; it will not launch a second instance.' })
          }
          if (bound) {
            if (project.instance.phase !== 'ready') await projectState.setInstance(agent.id, { phase: 'ready' })
            return { status: 'ready', projectId: agent.id, designPath: args.path, instancePhase: 'ready' }
          }
          await recordFailure(projectState, agent.id, 'BINDING_NOT_READY')
          return unavailable('binding', 'binding_not_ready', { designPath: args.path })
        }
        const parent = await pathInfo(statPath, path.dirname(args.path))
        if (!parent?.isDirectory()) return unavailable('validate', 'directory_not_found', { designPath: args.path })
        const existing = await pathInfo(lstatPath, args.path)
        if (args.action === 'create' && existing) return unavailable('validate', 'already_exists', { designPath: args.path })
        if (args.action === 'open' && !existing) return unavailable('validate', 'not_found', { designPath: args.path })
        if (existing && !existing.isFile()) return unavailable('validate', 'not_a_regular_file', { designPath: args.path })
        const claimed = await projectState.beginLaunch({ projectId: agent.id, childSessionId: agent.id,
          controllerSessionId: agent.session.header.parentSession, designPath: args.path, workspacePath: identity.cwd, action: args.action })
        if (!claimed) return unavailable('validate', 'assignment_mismatch', { designPath: args.path })
        try { release = await reserve(identity.id) } catch {
          await recordFailure(projectState, agent.id, 'RESERVATION_UNAVAILABLE')
          return unavailable('reserve', 'reservation_unavailable', { designPath: args.path })
        }
        if (typeof release !== 'function') {
          await recordFailure(projectState, agent.id, 'RESERVATION_UNAVAILABLE')
          return unavailable('reserve', 'reservation_unavailable', { designPath: args.path })
        }
        signal.throwIfAborted()
        launchStarted = true
        // The companion route file may not be published yet when a new child starts work.
        const engineerRoute = {
          designId: identity.id, childId: agent.id, controllerId: project.controllerSessionId,
          isCurrent: () => isManagedChild(agent) && projectState.isOwnershipVerified(agent.id)
            && projectState.design(identity.id)?.childSessionId === agent.id
            && projectState.project(agent.id)?.instance.phase === 'launching',
        }
        const request = { action: args.action, designPath: args.path, signal, engineerRoute }
        const opened = timings ? await timings.measure(agent.id, 'launch', observeHome => launch({ ...request, observeHome }))
          : await launch(request)
        if (opened.status !== 'ready') {
          const unknown = opened.reason === 'launch_failed' || opened.reason === 'aborted' || opened.createdPath !== undefined
          await recordFailure(projectState, agent.id, opened.reason, unknown)
          return unavailable('launch', unknown ? 'outcome_unknown' : opened.reason ?? 'editor_not_verified', {
            designPath: args.path, ...(opened.createdPath ? { createdPath: opened.createdPath } : {}),
            nextStep: unknown ? 'Inspect the editor and target file before using project recovery controls. Do not retry this launch automatically.'
              : opened.nextStep ?? 'Resolve the reported editor failure before another explicit attempt.',
          })
        }
        if (typeof opened.designPath !== 'string' || pathKey(opened.designPath) !== pathKey(args.path)) {
          await recordFailure(projectState, agent.id, 'WRONG_DOCUMENT', true)
          return unavailable('launch', 'outcome_unknown', { designPath: args.path,
            nextStep: 'The editor did not verify the assigned document. Inspect it before using project recovery controls.' })
        }
        const verified = await pathInfo(lstatPath, args.path)
        if (!verified?.isFile() || verified.size === 0) {
          await recordFailure(projectState, agent.id, 'FILE_NOT_VERIFIED', true)
          return unavailable('launch', 'outcome_unknown', { designPath: args.path,
            nextStep: 'The assigned file was not verified after launch. Inspect it before using project recovery controls.' })
        }
        launchVerified = true
        await projectState.setInstance(agent.id, { phase: 'binding' })
        if (!await bind(agent.id, signal)) {
          await recordFailure(projectState, agent.id, 'BINDING_NOT_READY')
          return unavailable('binding', 'binding_not_ready', { designPath: args.path,
            nextStep: 'Keep the editor open and retry binding through this same tool; it will not launch a second instance.' })
        }
        await projectState.setInstance(agent.id, { phase: 'ready' })
        return { status: 'ready', projectId: agent.id, designPath: args.path, instancePhase: 'ready' }
      } catch {
        if (launchStarted && !launchVerified) {
          try { await recordFailure(projectState, agent.id, 'OUTCOME_UNKNOWN', true) }
          catch (stateError) { console.warn('RedEDA unknown launch outcome could not be recorded:', stateError) }
          return unavailable('launch', 'outcome_unknown', { designPath: args.path,
            nextStep: 'Inspect the editor and target file before using project recovery controls. Do not retry this launch automatically.' })
        }
        if (launchVerified) {
          try { await recordFailure(projectState, agent.id, 'BINDING_NOT_READY') }
          catch (stateError) { console.warn('RedEDA binding interruption could not be recorded:', stateError) }
          return unavailable('binding', signal.aborted ? 'cancelled' : 'binding_unavailable', { designPath: args.path,
            nextStep: 'Keep the verified editor open and retry binding through this same tool; it will not launch a second instance.' })
        }
        return unavailable('validate', signal.aborted ? 'cancelled' : 'filesystem_error', { designPath: args.path })
      } finally {
        try { if (typeof release === 'function') await release() }
        catch (error) { console.warn('RedEDA project window reservation release failed:', error) }
        finally { inFlight.delete(agent.id) }
      }
    },
  }
  ctx.effect(() => ctx.tools.include({
    get: (name, agent) => name === toolName && isManagedChild(agent) ? definition : undefined,
    getAll: agent => isManagedChild(agent) ? [definition] : [],
  }), 'rededa: project-child instance ownership')
}
