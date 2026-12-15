/** Load RedPCB actions and resolve each action to the atomic skills it may use. */
import { readFileSync } from 'node:fs'

const actionName = /^[a-z][a-z0-9-]+$/u
const actionKinds = new Set(['skill', 'business', 'scenario'])
const lifecycles = new Set(['product', 'development'])

function validEntry(entry) {
  if (typeof entry !== 'string' || entry.includes('\\')) return false
  const parts = entry.split('/')
  return parts.length >= 3 && !parts.some(part => part === '' || part === '.' || part === '..')
    && (parts[0] === 'skills' || parts[0] === 'bussiness') && parts.at(-1) === 'SKILL.md'
}

function declaration(row, source) {
  const requires = Array.isArray(row?.requires) ? row.requires : undefined
  const invalid = typeof row !== 'object' || row === null || !actionName.test(row.id ?? '')
    || !actionKinds.has(row.kind) || !lifecycles.has(row.lifecycle) || typeof row.userInvocable !== 'boolean'
    || !validEntry(row.entry) || requires === undefined
    || row.methodVersion !== undefined && (row.kind !== 'skill' || !Number.isSafeInteger(row.methodVersion) || row.methodVersion < 1)
    || requires.some(id => typeof id !== 'string' || !actionName.test(id))
    || new Set(requires).size !== requires.length
    || (row.kind === 'skill' ? requires.length !== 0 || row.entry !== `skills/${row.id}/SKILL.md`
      : requires.length === 0 || !row.entry.startsWith('bussiness/'))
  if (invalid) throw new Error(`Invalid business action in ${source}`)
  return { ...row, requires: [...requires] }
}

/**
 * Validate an action catalog and resolve every entry to its transitive atomic skills.
 * @param rows - parsed catalog document.
 * @param source - catalog location named in failures.
 * @returns actions keyed by action id.
 */
export function parseBusinessActions(rows, source = 'business action catalog') {
  if (!Array.isArray(rows) || rows.length === 0) throw new Error(`Empty action catalog: ${source}`)
  const actions = new Map()
  for (const row of rows) {
    const action = declaration(row, source)
    if (actions.has(action.id)) throw new Error(`Duplicate business action ${action.id} in ${source}`)
    actions.set(action.id, action)
  }
  for (const action of actions.values()) {
    for (const required of action.requires) {
      if (!actions.has(required)) throw new Error(`Unknown action dependency ${required} for ${action.id} in ${source}`)
    }
  }

  const resolved = new Map()
  const resolving = new Set()
  const resolve = id => {
    if (resolved.has(id)) return resolved.get(id)
    if (resolving.has(id)) throw new Error(`Business action dependency cycle at ${id} in ${source}`)
    resolving.add(id)
    const action = actions.get(id)
    const skills = action.kind === 'skill' ? [id] : action.requires.flatMap(required => resolve(required).skills)
    resolving.delete(id)
    const value = { ...action, skills: [...new Set(skills)] }
    resolved.set(id, value)
    return value
  }
  for (const id of actions.keys()) resolve(id)
  return resolved
}

function readBody(root, action) {
  const source = new URL(action.entry, root)
  const body = readFileSync(source, 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/u, '').trim()
  if (!body) throw new Error(`Empty business action ${action.id}: ${source.href}`)
  return body
}

/**
 * Load product actions and, when requested, development-only scenarios.
 * @param options - lifecycle selection for this host deployment.
 * @returns enabled actions with loaded bodies and resolved atomic skills.
 */
export function loadBusinessActions({ includeDevelopment = false } = {}) {
  const root = new URL('../../rededa_bussiness_package/redpcb/', import.meta.url)
  const source = new URL('catalog.json', root)
  const parsed = parseBusinessActions(JSON.parse(readFileSync(source, 'utf8')), source.href)
  const enabled = new Map([...parsed].filter(([, action]) => action.lifecycle === 'product' || includeDevelopment))
  for (const action of enabled.values()) {
    for (const required of action.requires) {
      if (!enabled.has(required)) throw new Error(`Disabled action dependency ${required} for ${action.id} in ${source.href}`)
    }
  }
  return new Map([...enabled].map(([id, action]) => [id, { ...action, body: readBody(root, action) }]))
}

/**
 * Return the atomic skills that grant one action its editor tools.
 * @param action - one resolved action declaration.
 * @returns atomic skill ids, or an empty list for an invalid value.
 */
export function actionSkills(action) {
  return Array.isArray(action?.skills) ? action.skills : []
}

/**
 * Return whether a capability belongs to at least one atomic skill required by the action.
 * @param action - one resolved action declaration.
 * @param capability - one editor capability declaration.
 * @returns true when the action may expose that capability.
 */
export function actionAllowsCapability(action, capability) {
  const declared = Array.isArray(capability?.skills) ? capability.skills
    : typeof capability?.skill === 'string' ? [capability.skill] : []
  const allowed = new Set(actionSkills(action))
  return declared.some(skill => allowed.has(skill))
}
