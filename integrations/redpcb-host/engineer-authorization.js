const once = '仅此一次', session = '本会话允许', reject = '拒绝'

/** Only a fixed selection from the current human answerer can grant instance access. */
export async function askEngineerAccess(ctx, exec, detail) {
  const id = 'engineer-access'
  const reply = await ctx.get('userQuestions')?.ask({ agent:exec.agent, signal:exec.signal, questions:[{id,question:'允许此工程师执行白名单外的操作吗？',detail,
    options:[once,reject,session].map(label=>({label})),intent:{kind:'approval',approve:once,reject,always:session}}] })
  const answer = reply?.answers?.[0]
  if (exec.signal.aborted || reply?.answers?.length !== 1 || answer?.id !== id || answer.custom !== undefined || answer.selected?.length !== 1) return false
  return answer.selected[0] === once ? 'once' : answer.selected[0] === session ? 'session' : false
}

/** Authorize one live engineer operation. Session grants belong to one engineer, action name and bound connection. */
export function createEngineerAuthorization(ctx, { controllerOf, current, confirm }) {
  const grants = new WeakMap()
  return async (exec, tool, details) => {
    try {
      const agent = exec.agent, parent = controllerOf(agent)
      const modeOf = () => ctx.get('permissionPresets')?.current((parent ?? agent).session)
      const mode = modeOf()
      const live = () => !exec.signal.aborted && current(agent, details) && controllerOf(agent) === parent && modeOf() === mode
      if (!live() || !['rededa-restricted', 'rededa-autonomous'].includes(mode)) return false
      if (details.external) {
        if (!parent || !details.scope) return false
        const key = JSON.stringify([details.scope.action, details.designPath, tool, details.fileScope ?? details.args])
        let engineers = grants.get(details.generation)
        if (!engineers) grants.set(details.generation, engineers = new WeakMap())
        let allowed = engineers.get(agent)
        if (!allowed) engineers.set(agent, allowed = new Set())
        if (!allowed.has(key)) {
          const detail = `工程：${details.designPath}\n工程师：${agent.id}\n动作：${details.scope.action}\n操作：${tool}\n参数：${JSON.stringify(details.args)}\n授权范围：${details.fileLabel ?? '仅此工具及相同参数'}。本会话授权仅限本工程师、当前动作及上述范围；更换会话或重新连接需再次授权。`
          // UserQuestions accepts live root agents only. The child keeps ownership of the pending operation.
          const choice = await confirm(parent, exec, tool, {...details, accessDetail:detail})
          if (!live() || (choice !== 'once' && choice !== 'session')) return false
          if (choice === 'session') allowed.add(key)
          return live
        }
      }
      if (mode === 'rededa-restricted' && (!parent || !await confirm(parent, exec, tool, details))) return false
      return live() && live
    } catch (error) { return false } // No verified owner, active question service, or committed approval.
  }
}
