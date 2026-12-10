/** Load the RedPCB package's executable capability declarations from its repository-local installation. */
import { readFileSync } from 'node:fs'

const skillName = /^[a-z][a-z0-9-]+$/u
const toolName = /^[a-z][a-z0-9_]+$/u

/**
 * Validate one declaration row and normalize it to one tool and its business skills.
 * @param row - one parsed capabilities.json entry.
 * @param source - catalog location named in the failure.
 * @returns the row with a deduplicated `skills` list.
 */
function declaration(row, source) {
  const skills = Array.isArray(row?.skills) ? row.skills : row?.skill === undefined ? [] : [row.skill]
  const invalid = typeof row !== 'object' || row === null || !toolName.test(row.tool ?? '')
    || skills.length === 0 || skills.some(skill => typeof skill !== 'string' || !skillName.test(skill))
    || (row.approval !== undefined && row.approval !== 'free')
    || (row.arguments !== undefined && row.arguments !== 'empty-object')
    // A reply-only declaration owns the user-facing report; it is never a free call.
    || (row.verification !== undefined && (row.verification !== 'editor-reply-only' || !row.label || !row.report
      || row.arguments !== 'empty-object' || row.approval !== undefined))
  if (invalid) throw new Error(`Invalid business capability in ${source}`)
  return { ...row, skills: [...new Set(skills)] }
}

/**
 * Parse one catalog document into its tool-keyed declaration map.
 * @param rows - parsed JSON value of the catalog document.
 * @param source - catalog location named in every failure.
 * @returns declarations keyed by editor tool name.
 */
export function parseBusinessCapabilities(rows, source = 'business capabilities') {
  if (!Array.isArray(rows) || rows.length === 0) throw new Error(`Empty business capability catalog: ${source}`)
  const catalog = new Map()
  for (const row of rows) {
    const declarationRow = declaration(row, source)
    if (catalog.has(declarationRow.tool)) throw new Error(`Duplicate business capability for ${declarationRow.tool} in ${source}`)
    catalog.set(declarationRow.tool, declarationRow)
  }
  return catalog
}

/** Load the declarations shipped beside the business package's skills. */
export function loadBusinessCapabilities() {
  const source = new URL('../../rededa_bussiness_package/redpcb/capabilities.json', import.meta.url)
  return parseBusinessCapabilities(JSON.parse(readFileSync(source, 'utf8')), source.href)
}

/**
 * Report the business skills one declaration may be exposed under.
 * @param capability - one catalog entry, or a caller-supplied declaration.
 * @returns the declared skills, empty when the entry declares none.
 */
export function capabilitySkills(capability) {
  if (Array.isArray(capability?.skills)) return capability.skills
  return typeof capability?.skill === 'string' ? [capability.skill] : []
}

/** Only admit an editor operation compatible with the package's in-place call. */
export function compatibleCapability(capability, tool) {
  if (capability?.arguments !== 'empty-object') return true
  const schema = tool.inputSchema
  const supported = ['type', 'description', 'title', '$schema', 'properties', 'required', 'additionalProperties']
  return schema?.type === 'object' && Object.keys(schema).every(key => supported.includes(key))
    && Object.keys(schema.properties ?? {}).length === 0 && (schema.required === undefined || Array.isArray(schema.required) && schema.required.length === 0)
}