/** Windows RedEDA design identity for companion windows; the URL fragment stays on the client. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'

interface RededaDesignIdentity {
  readonly id: string
  readonly cwd: string
  readonly filename: string
}

/** Derive the Host-compatible identity without crossing the Client package boundary. */
async function rededaDesignIdentity(designPath: string): Promise<RededaDesignIdentity> {
  const path = designPath.replaceAll('\\', '/')
  const parts = path.split('/')
  if (!/^[a-z]:$/iu.test(parts[0] ?? '') || !/\.rpcb$/iu.test(path)
    || parts.slice(1).some(part => !part || /[\u0000-\u001f<>:"|?*]/u.test(part) || /[. ]$/u.test(part))) {
    throw new Error('Invalid RedEDA design path')
  }
  const bytes = new TextEncoder().encode(`rededa-design:v1:${path.toLowerCase()}`)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  const cwd = parts.length === 2 ? `${parts[0]}/` : parts.slice(0, -1).join('/')
  return { id: `rededa-${hex}`, cwd, filename: path.slice(path.lastIndexOf('/') + 1) }
}

/**
 * Read the companion URL's design reference.
 * @param fragment - Browser fragment including the `#rededaDesign=` prefix.
 * @returns Stable Session identity and the design's working directory and filename.
 */
export async function designTarget(fragment: string): Promise<{ id: SessionId; cwd: string; filename: string }> {
  const prefix = '#rededaDesign='
  if (!fragment.startsWith(prefix)) throw new Error('Invalid RedEDA design path')
  const target = await rededaDesignIdentity(decodeURIComponent(fragment.slice(prefix.length)))
  return { ...target, id: target.id as SessionId }
}
