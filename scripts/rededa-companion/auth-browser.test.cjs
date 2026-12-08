/** Exercise the browser cookie exchange against an isolated loopback fixture. */
'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createServer } = require('node:http')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const { mkdtemp, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const exec = promisify(execFile)

test('isolated Edge profile requires authorization once and reuses the cookie', { skip: process.platform !== 'win32' }, async () => {
  const profile = await mkdtemp(join(tmpdir(), 'rededa-auth-test-'))
  let exchanges = 0
  const server = createServer((req, res) => {
    if (req.url === '/?token=fixture-only') {
      exchanges++
      res.writeHead(303, { Location: '/', 'Set-Cookie': 'side=test; Path=/; HttpOnly; Max-Age=120' })
    } else res.writeHead(req.headers.cookie === 'side=test' ? 200 : 401)
    res.end()
  })
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${server.address().port}/`
    const run = (token, address = base) => exec(process.execPath, [join(__dirname, 'auth-browser.cjs'), profile, address], {
      env: { ...process.env, REDEDA_COMPANION_TOKEN: token }, timeout: 30000,
    })
    await assert.rejects(run('fixture-only', 'http://example.invalid/'))
    await assert.rejects(run(''))
    await run('fixture-only')
    await run('')
    assert.equal(exchanges, 1)
  } finally {
    await new Promise(resolve => server.close(resolve))
    await rm(profile, { recursive: true, force: true, maxRetries: 3 })
  }
})
