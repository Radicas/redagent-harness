import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { executionId, rededaDesignIdentity } from '../identity.mjs'
import { publishProjectRoute, reserveProjectWindow } from '../reservation.js'

const exec = promisify(execFile)
test('companion hints contain only the current execution address and can return to the original controller', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'rededa-routes-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const { id: designId } = await rededaDesignIdentity('C:/EDA/板1.rpcb')
  const route = { designId, controllerId: 'new-root', childId: executionId(designId, 'new-root') }
  const read = async () => JSON.parse(await readFile(join(directory, designId + '.json'), 'utf8'))
  await publishProjectRoute({ ...route, task: 'not for navigation' }, directory)
  assert.deepEqual(await read(), route)
  await assert.rejects(publishProjectRoute({ ...route, controllerId: 'other' }, directory))
  await assert.rejects(publishProjectRoute({ ...route, designId: '../other' }, directory))
  const original = { designId, controllerId: 'original', childId: designId }
  await publishProjectRoute(original, directory)
  assert.deepEqual(await read(), original)
})
test('only the reserved design waits until handoff is released', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'rededa-reservation-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const id = (await rededaDesignIdentity('C:/EDA/板1.rpcb')).id
  const release = await reserveProjectWindow(id, directory)
  await assert.rejects(reserveProjectWindow(id, directory), { code: 'EEXIST' })
  const probe = async () => {
    const source = fileURLToPath(new URL('../../../scripts/rededa-companion/window-core.ps1', import.meta.url))
    const { stdout } = await exec('pwsh', ['-NoProfile', '-Command', ". $env:REDEDA_TEST_SOURCE; (Test-ProjectWindowPending 'C:\\EDA\\板1.rpcb' $env:REDEDA_TEST_DIR); (Test-ProjectWindowPending 'C:\\EDA\\板2.rpcb' $env:REDEDA_TEST_DIR)"], {env: {...process.env, REDEDA_TEST_SOURCE:source, REDEDA_TEST_DIR:directory}})
    return stdout.trim().split(/\s+/)
  }
  if (process.platform === 'win32') assert.deepEqual(await probe(), ['True','False'])
  await release(); await release()
  if (process.platform === 'win32') assert.deepEqual(await probe(), ['False','False'])
  await (await reserveProjectWindow(id, directory))()
  await assert.rejects(reserveProjectWindow('../escape', directory))
})
