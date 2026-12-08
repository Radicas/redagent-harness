/** Windows RedEDA design identity for companion windows; the URL fragment stays on the client. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** Resolve a local drive path into the design's stable Host identity and working directory. */
export async function designTarget(fragment: string): Promise<{ id: SessionId; cwd: string; filename: string }> {
  const path = decodeURIComponent(fragment.slice('#rededaDesign='.length)).replaceAll('\\', '/')
  const parts = path.split('/')
  if (!fragment.startsWith('#rededaDesign=') || !/^[a-z]:$/iu.test(parts[0] ?? '') || !/\.rpcb$/iu.test(path)
    || parts.slice(1).some(part => !part || /[\u0000-\u001f<>:"|?*]/u.test(part) || /[. ]$/u.test(part))) {
    throw new Error('Invalid RedEDA design path')
  }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`rededa-design:v1:${path.toLowerCase()}`))
  const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  const cwd = parts.length === 2 ? `${parts[0]}/` : parts.slice(0, -1).join('/')
  return { id: `rededa-${hex}` as SessionId, cwd, filename: path.slice(path.lastIndexOf('/') + 1) }
}
