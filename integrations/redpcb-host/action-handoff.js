/** Scope writes to the action delivered to a controller's durable, named PCB engineer. */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { capabilitySkills } from './business-capabilities.js'
import { handoffEntry } from './business-policy.js'

const name = 'rededa_assign_action'
const unavailable = reason => ({ status: 'unavailable', reason })

/** Assignments are installed only when their relayed user message is committed on the intended child. */
export function createActionHandoffs(ctx, capabilities, { awaitBinding } = {}) {
  const records = new Map()
  const skills = new Map()
  for (const capability of capabilities.values()) {
    for (const skill of capabilitySkills(capability)) {
      if (skills.has(skill)) continue
      if (!/^[a-z][a-z0-9-]+$/u.test(skill)) throw new Error(`Invalid RedPCB action: ${skill}`)
      const body = readFileSync(new URL(`../../rededa_bussiness_package/redpcb/skills/${skill}/SKILL.md`, import.meta.url), 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/u, '').trim()
      if (!body) throw new Error(`Empty business skill: ${skill}`)
      skills.set(skill, body)
    }
  }
  const root = agent => agent && ctx.agents.get(agent.id) === agent && agent.session?.id === agent.id && !agent.id.startsWith('rededa-')
    && agent.session.header && agent.session.header.origin === undefined && agent.session.header.parentSession === undefined
  const drop = r => { if (records.get(r.id) === r) records.delete(r.id); r.controller.abort() }
  const api = {
    get(agent) {
      const r = records.get(agent?.id)
      return r && r.child === agent && root(r.parent) ? r.scope : undefined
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
        parameters: { type:'object', additionalProperties:false, required:['agent','action','task'], properties:{ agent:{type:'string'},action:{type:'string',enum:[...skills.keys()]},task:{type:'string',minLength:1,maxLength:4000} } },
        output:{schema:{type:'object'},render:(_args,value)=>[{type:'text',text:JSON.stringify(value)}]},
        async execute(args, exec) {
          if (!root(exec.agent)) return unavailable('not_controller')
          if (!args || !skills.has(args.action) || typeof args.task !== 'string' || !args.task.trim() || args.task.length>4000) return unavailable('invalid_action')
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
              {type:'text', text:r.notice}, {type:'text', text:args.task}, {type:'text', text:skills.get(args.action)},
            ], {signal:AbortSignal.any([exec.signal,controller.signal])})
            if (records.get(entry.id) !== r) return unavailable('assignment_replaced')
            return {status:'assigned', action:args.action, sessionId:entry.id, messageId}
          } catch (error) { drop(r); return unavailable('handoff_unavailable') }
        },
      }
      inner.effect(() => inner.tools.include({get:(tool,agent)=>tool===name && root(agent)?definition:undefined,getAll:agent=>root(agent)?[definition]:[]}), 'rededa: assign a catalogued PCB action')
    },
  }
  return api
}
