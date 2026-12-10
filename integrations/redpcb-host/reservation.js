/** Prevent the desktop follower from opening a blank standalone session while a parent attaches a PCB child. */
import { mkdir, open, unlink } from 'node:fs/promises'
import { join } from 'node:path'

export async function reserveProjectWindow(sessionId, directory = undefined) {
  if (!/^rededa-[0-9a-f]{64}$/.test(sessionId)) throw new Error('Invalid RedPCB design identity')
  // Shared by local RedEDA windows, not a credential, protocol endpoint or authority to act on a session.
  const root = directory ?? join(process.env.LOCALAPPDATA, 'RedEDA', 'Companion', 'pending')
  await mkdir(root, { recursive: true })
  const path = join(root, sessionId + '.lock')
  const file = await open(path, 'wx', 0o600)
  try { await file.writeFile(`${process.pid}\n`); await file.close() }
  catch (error) { await file.close(); await unlink(path); throw error }
  let released = false
  return async () => {
    if (released) return
    await unlink(path)
    released = true
  }
}
