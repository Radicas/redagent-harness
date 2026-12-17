/** Windows RedEDA design identity for companion windows; the URL fragment stays on the client. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'

interface RededaDesignIdentity {
  readonly id: SessionId
  readonly controllerId?: SessionId
  readonly cwd: string
  readonly filename: string
}

async function rededaId(key: string): Promise<SessionId> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))
  const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  return `rededa-${hex}` as SessionId
}

/** Derive the Host-compatible identity without crossing the Client package boundary. */
async function rededaDesignIdentity(designPath: string): Promise<RededaDesignIdentity> {
  const path = designPath.replaceAll('\\', '/')
  const parts = path.split('/')
  if (!/^[a-z]:$/iu.test(parts[0] ?? '') || !/\.rpcb$/iu.test(path)
    || parts.slice(1).some(part => !part || /[\u0000-\u001f<>:"|?*]/u.test(part) || /[. ]$/u.test(part))) {
    throw new Error('Invalid RedEDA design path')
  }
  const id = await rededaId(`rededa-design:v1:${path.toLowerCase()}`)
  const cwd = parts.length === 2 ? `${parts[0]}/` : parts.slice(0, -1).join('/')
  return { id, cwd, filename: path.slice(path.lastIndexOf('/') + 1) }
}

/**
 * Read the companion URL's design reference.
 * @param fragment - Browser fragment including the `#rededaDesign=` prefix.
 * @returns A path-based Session or a child requiring parent verification.
 * `rededaParent` keeps the design ID; `rededaController` derives the execution ID.
 * @throws If the path or controller is invalid or improperly encoded.
 */
export async function designTarget(fragment: string): Promise<RededaDesignIdentity> {
  const prefix = '#rededaDesign='
  if (!fragment.startsWith(prefix)) throw new Error('Invalid RedEDA design path')
  const [path, controller, ...extra] = fragment.slice(prefix.length).split('&')
  if (!path) throw new Error('Invalid RedEDA design path')
  const target = await rededaDesignIdentity(decodeURIComponent(path))
  if (controller === undefined) return target
  const key = controller.startsWith('rededaParent=') ? 'rededaParent=' : 'rededaController='
  if (!controller.startsWith(key) || extra.length > 0) throw new Error('Invalid RedEDA controller')
  const controllerId = decodeURIComponent(controller.slice(key.length))
  if (!/^[A-Za-z0-9_-]{1,128}$/u.test(controllerId)) throw new Error('Invalid RedEDA controller')
  const id = key === 'rededaParent=' ? target.id : await rededaId(`rededa-execution:v1:${target.id}:${controllerId}`)
  return { ...target, id, controllerId: controllerId as SessionId }
}
