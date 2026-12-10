import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { rededaDesignIdentity } from '../identity.mjs'
import { reserveProjectWindow } from '../reservation.js'

const exec = promisify(execFile)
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
