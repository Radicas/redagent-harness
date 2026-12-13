/** Scope writes to the action delivered to a controller's durable, named PCB engineer. */
import { randomUUID } from 'node:crypto'
import { actionSkills } from './business-actions.js'
import { handoffEntry } from './business-policy.js'

const name = 'rededa_assign_action'
const readName = 'rededa_read_skill'
const unavailable = reason => ({ status: 'unavailable', reason })

/** Assignments are installed only when their relayed user message is committed on the intended child. */
export function createActionHandoffs(ctx, actions, { awaitBinding, authorizeLocal } = {}) {
  const records = new Map()
  const readDefinitions = new WeakMap()
  const assignable = [...actions.values()].filter(action => action.userInvocable)
  if (assignable.length === 0 || assignable.some(action => !action.body)) throw new Error('RedPCB has no assignable business actions')
  const root = agent => agent && ctx.agents.get(agent.id) === agent && agent.session?.id === agent.id && !agent.id.startsWith('rededa-')
    && agent.session.header && agent.session.header.origin === undefined && agent.session.header.parentSession === undefined
  const drop = r => { if (records.get(r.id) === r) records.delete(r.id); r.controller.abort() }
  const api = {
    get(agent) {
      const r = records.get(agent?.id)
      return r && r.child === agent && root(r.parent) ? r.scope : undefined
    },
    isDefinition(agent, definition) {
      const scope = api.get(agent)
      return scope !== undefined && readDefinitions.get(scope) === definition
    },
    disposeAgent(agent) {
      for (const r of records.values()) if (r.child === agent || r.parent === agent) drop(r)
    },
    register(inner, managed) {
      inner.effect(() => () => { for (const r of records.values()) drop(r) }, 'rededa: revoke assigned actions')
      inner.on('session/event', (session, event) => {
        if (event.type !== 'user/message') return
        const r = records.get(session.id), msg = event.data
        if (!r || r.child || msg.source?.kind !== 'agent-message' || msg.source.senderSessionId !== r.parent.id || msg.content[1]?.text !== r.notice) return
        const child = ctx.agents.get(session.id)
        if (child?.session === session && managed(child) && child.session.header.parentSession === r.parent.id && root(r.parent)) r.child = child
      })
      const definition = {
        name, description: 'Assign the selected business action and user task to the existing PCB engineer named by rededa_project. Use again when the user changes action; do not resend via send_message. Assignment is not write approval.',
        parameters: { type:'object', additionalProperties:false, required:['agent','action','task'], properties:{ agent:{type:'string'},action:{type:'string',enum:assignable.map(action=>action.id),description:'Registered business action. Development scenarios appear only when the host enables them.'},task:{type:'string',minLength:1,maxLength:4000} } },
        output:{schema:{type:'object'},render:(_args,value)=>[{type:'text',text:JSON.stringify(value)}]},
        async execute(args, exec) {
          if (!root(exec.agent)) return unavailable('not_controller')
          const action = actions.get(args?.action)
          if (!action?.userInvocable || typeof args.task !== 'string' || !args.task.trim() || args.task.length>4000) return unavailable('invalid_action')
          const entries = inner.sessionProjections.snapshot(exec.agent.session, ['subagentCatalog']).values.subagentCatalog
          const entry = handoffEntry(entries, args.agent)
          if (!entry || inner.workspaceRegistry.archivedSessionIds.includes(entry.id)) return unavailable('not_project_child')
          const child = ctx.agents.get(entry.id)
          if (child && (!managed(child) || child.session.header.parentSession !== exec.agent.id)) return unavailable('not_project_child')
          exec.signal.throwIfAborted()
          const previous = records.get(entry.id)
          if (previous) drop(previous)
          const controller = new AbortController()
          const r = { id:entry.id, parent:exec.agent, child:undefined, controller, scope:{ action:args.action, signal:controller.signal }, notice:`RedEDA action: ${args.action}\nAssignment: ${randomUUID()}` }
          records.set(entry.id, r)
          try {
            // Deliver only after the host verifies the editor, so the engineer's first step sees its design tools.
            if (awaitBinding && !await awaitBinding(entry.id, AbortSignal.any([exec.signal, controller.signal]))) {
              if (records.get(entry.id) === r) drop(r)
              return unavailable('binding_not_ready')
            }
            if (records.get(entry.id) !== r) return unavailable('assignment_replaced')
            const messageId = await inner.subagents.sendMessage(exec.agent, entry.id, [
              {type:'text', text:r.notice}, {type:'text', text:args.task}, {type:'text', text:action.body},
            ], {signal:AbortSignal.any([exec.signal,controller.signal])})
            if (records.get(entry.id) !== r) return unavailable('assignment_replaced')
            return {status:'assigned', action:args.action, sessionId:entry.id, messageId}
          } catch (error) { drop(r); return unavailable('handoff_unavailable') }
        },
      }
      const readDefinition = agent => {
        const scope = api.get(agent)
        const action = actions.get(scope?.action)
        const allowed = actionSkills(action)
        if (!scope || action?.kind === 'skill' || allowed.length === 0) return undefined
        const existing = readDefinitions.get(scope)
        if (existing) return existing
        const definition = {
          name: readName,
          description: 'Read one atomic RedPCB skill required by the current assigned workflow. Use the workflow reference names before calling that skill\'s editor tools.',
          parameters: { type:'object', additionalProperties:false, required:['skill'], properties:{ skill:{type:'string',enum:allowed,description:'Atomic skill required by the active workflow.'} } },
          output:{schema:{type:'object'},render:(_args,value)=>[{type:'text',text:JSON.stringify(value)}]},
          async execute(args, exec) {
            if (api.get(exec.agent) !== scope || scope.signal.aborted) return unavailable('action_changed')
            if (!args || !allowed.includes(args.skill)) return unavailable('invalid_skill')
            const skill = actions.get(args.skill)
            if (skill?.kind !== 'skill') return unavailable('invalid_skill')
            const permitted = await authorizeLocal?.(exec, readName, {skill:skill.id})
            if (typeof permitted !== 'function' || !permitted() || scope.signal.aborted || api.get(exec.agent) !== scope) return unavailable('not_approved')
            return { status:'ok', skill:skill.id, content:skill.body }
          },
        }
        readDefinitions.set(scope, definition)
        return definition
      }
      const included = {
        get(tool, agent) {
          if (tool === name && root(agent)) return definition
          if (tool === readName) return readDefinition(agent)
          return undefined
        },
        getAll(agent) {
          const tools = root(agent) ? [definition] : []
          const reader = readDefinition(agent)
          if (reader) tools.push(reader)
          return tools
        },
      }
      inner.effect(() => inner.tools.include(included), 'rededa: assign actions and read their required skills')
    },
  }
  return api
}
