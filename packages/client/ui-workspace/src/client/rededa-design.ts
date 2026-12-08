/** Windows RedEDA design identity for companion windows; the URL fragment stays on the client. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { rededaDesignIdentity } from '../../../../../integrations/redpcb-host/identity.mjs'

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
