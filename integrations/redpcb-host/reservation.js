/** Prevent the desktop follower from opening a blank standalone session while a parent attaches a PCB child. */
import { randomUUID } from 'node:crypto'
import { mkdir, open, rename, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { executionId } from './identity.mjs'

/**
 * Publish a navigation hint only after the child has accepted its assignment.
 * @param route Stable design, current child and issuing controller identifiers.
 * @param directory Local profile's companion route directory.
 */
export async function publishProjectRoute({ designId, childId, controllerId }, directory) {
  const derived = executionId(designId, controllerId)
  if (childId !== designId && childId !== derived) throw new Error('Invalid RedEDA companion target')
  await mkdir(directory, { recursive: true })
  const target = join(directory, designId + '.json')
  const temp = `${target}.${randomUUID()}.tmp`
  const file = await open(temp, 'wx', 0o600)
  try {
    try { await file.writeFile(JSON.stringify({ designId, childId, controllerId }) + '\n') }
    finally { await file.close() }
    await rename(temp, target)
  } catch (error) {
    await unlink(temp)
    throw error
  }
}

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
