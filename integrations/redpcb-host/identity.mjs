import { createHash } from 'node:crypto'

/**
 * @param designId Stable design identity, independent of the issuing controller.
 * @param controllerId Live root whose own child history will receive the assignment.
 * @returns A deterministic execution address, never an authorization grant.
 */
export function executionId(designId, controllerId) {
  if (!/^rededa-[a-f0-9]{64}$/u.test(designId) || !/^[A-Za-z0-9_-]{1,128}$/u.test(controllerId)) {
    throw new RangeError('Invalid RedEDA execution identity')
  }
  return 'rededa-' + createHash('sha256').update(`rededa-execution:v1:${designId}:${controllerId}`).digest('hex')
}

/**
 * Derive a companion Session identity from the same local design path seen by the editor and browser.
 * @param {string} designPath Absolute Windows drive path of a saved .rpcb file, not URL encoded.
 * @returns {Promise<{ id: string, cwd: string, filename: string }>} Case-insensitive v1 id and case-preserving display paths.
 */
export async function rededaDesignIdentity(designPath) {
  const path = designPath.replaceAll('\\', '/')
  const parts = path.split('/')
  if (!/^[a-z]:$/iu.test(parts[0]) || !/\.rpcb$/iu.test(path)
    || parts.slice(1).some(part => !part || /[\u0000-\u001f<>:"|?*]/u.test(part) || /[. ]$/u.test(part))) {
    throw new Error('Invalid RedEDA design path')
  }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`rededa-design:v1:${path.toLowerCase()}`))
  const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  const cwd = parts.length === 2 ? `${parts[0]}/` : parts.slice(0, -1).join('/')
  return { id: `rededa-${hex}`, cwd, filename: path.slice(path.lastIndexOf('/') + 1) }
}
