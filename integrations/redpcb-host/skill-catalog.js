/** Project-wide RedEDA skill discovery and on-demand body reads for managed children. */

const listName = 'rededa_list_skills'
const readName = 'rededa_read_skill'
const unavailable = reason => ({ status: 'unavailable', reason })

/** Register the complete enabled domain catalog without changing editor-tool availability after reads. */
export function registerSkillCatalog(ctx, { actions, isManagedChild }) {
  const entries = [...actions.values()]
  if (entries.length === 0 || entries.some(action => typeof action.body !== 'string' || !action.body)) {
    throw new Error('RedEDA has no readable domain skill catalog')
  }
  const ids = entries.map(action => action.id)
  const publicEntries = entries.map(action => ({
    id: action.id,
    kind: action.kind,
    lifecycle: action.lifecycle,
    userInvocable: action.userInvocable,
    requires: [...action.requires],
  }))
  const listDefinition = {
    name: listName,
    description: 'List every RedEDA skill and workflow enabled for this project Agent. Use the returned ids with rededa_read_skill when detailed instructions are needed.',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    output: { schema: { type: 'object' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    presentCall: () => ({ card: 'generic', title: 'List RedEDA skills', rawInput: {} }),
    execute(args, exec) {
      if (!isManagedChild(exec.agent)) return unavailable('not_project_agent')
      if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).length > 0) return unavailable('invalid_request')
      return { status: 'ok', skills: publicEntries }
    },
  }
  const readDefinition = {
    name: readName,
    description: "Read one enabled RedEDA skill or workflow body by id. Reading instructions never changes this project Agent's editor tools or permission set.",
    parameters: { type: 'object', additionalProperties: false, required: ['skill'], properties: {
      skill: { type: 'string', enum: ids, description: 'Enabled skill or workflow id returned by rededa_list_skills.' },
    } },
    output: { schema: { type: 'object' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    presentCall: args => ({ card: 'generic', title: 'Read RedEDA skill', rawInput: args }),
    execute(args, exec) {
      if (!isManagedChild(exec.agent)) return unavailable('not_project_agent')
      if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).length !== 1 || typeof args.skill !== 'string') {
        return unavailable('invalid_request')
      }
      const action = actions.get(args.skill)
      if (action === undefined) return unavailable('invalid_skill')
      return { status: 'ok', skill: action.id, kind: action.kind, content: action.body }
    },
  }
  const definitions = new Set([listDefinition, readDefinition])
  ctx.effect(() => ctx.tools.include({
    get(name, agent) {
      if (!isManagedChild(agent)) return undefined
      if (name === listName) return listDefinition
      if (name === readName) return readDefinition
      return undefined
    },
    getAll(agent) { return isManagedChild(agent) ? [listDefinition, readDefinition] : [] },
  }), 'rededa: complete project skill catalog')
  return { isDefinition: (agent, definition) => isManagedChild(agent) && definitions.has(definition) }
}
