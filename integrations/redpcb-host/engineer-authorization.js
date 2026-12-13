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

/** Scope external access to one live engineer, editor connection, operation and target. */
export function createEngineerAuthorization(ctx, { controllerOf, current, modeOf, confirm = (parent, exec, _tool, details) =>
  askEngineerAccess(ctx, { ...exec, agent: details.mode === 'autonomous' ? exec.agent : parent }, details.accessDetail) }) {
  const grants = new WeakMap()
  return async (exec, tool, details) => {
    try {
      const agent = exec.agent, parent = controllerOf(agent)
      if (!parent) return false
      const mode = modeOf(parent)
      const live = () => !exec.signal.aborted && current(agent, details) && controllerOf(agent) === parent && modeOf(parent) === mode
      if (!live() || !['restricted', 'autonomous'].includes(mode)) return false
      if (details.external) {
        const key = JSON.stringify([details.designPath, tool, details.fileScope ?? details.args])
        let engineers = grants.get(details.generation)
        if (!engineers) grants.set(details.generation, engineers = new WeakMap())
        let allowed = engineers.get(agent)
        if (!allowed) engineers.set(agent, allowed = new Set())
        if (!allowed.has(key)) {
          const detail = `工程：${details.designPath}\n工程师：${agent.id}\n操作：${tool}\n参数：${JSON.stringify(details.args)}\n授权范围：${details.fileLabel ?? '仅此工具及相同参数'}。本会话授权仅限本工程师及上述范围；更换会话或重新连接需再次授权。`
          const choice = await confirm(parent, exec, tool, { ...details, mode, accessDetail: detail })
          if (!live() || (choice !== 'once' && choice !== 'session')) return false
          if (choice === 'session') allowed.add(key)
          return live
        }
      }
      return live() && live
    } catch (error) { return false } // No verified owner, active question service, or committed approval.
  }
}
