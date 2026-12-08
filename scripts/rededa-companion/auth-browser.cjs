/** Authenticate an isolated companion Edge profile without putting credentials in browser URLs or argv. */
'use strict'
const { createRequire } = require('node:module')
const { isAbsolute, resolve } = require('node:path')
const { chromium } = createRequire(resolve(__dirname, '../../apps/web/package.json'))('playwright')

async function main() {
  const [profile, address] = process.argv.slice(2)
  const url = new URL(address)
  if (!profile || !isAbsolute(profile) || url.protocol !== 'http:' || url.hostname !== '127.0.0.1'
    || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Expected an absolute profile directory and a numeric loopback HTTP root.')
  }
  const token = process.env.REDEDA_COMPANION_TOKEN
  delete process.env.REDEDA_COMPANION_TOKEN
  const context = await chromium.launchPersistentContext(profile, { channel: 'msedge', headless: true })
  try {
    const request = () => context.request.get(url.href, { maxRedirects: 0, timeout: 10000 })
    const probe = await request()
    if (probe.status() === 200) return
    if (probe.status() !== 401 || !token) throw new Error('Profile needs authorization.')
    // APIRequestContext shares the browser cookie jar but creates no browser history entry.
    const exchange = await context.request.get(url.href, { params: { token }, maxRedirects: 0, timeout: 10000 })
    if (exchange.status() !== 303 || (await request()).status() !== 200) throw new Error('Authorization refused.')
  } finally {
    await context.close()
  }
}
main().catch(() => {
  // Playwright diagnostics can include the tokenized exchange URL. Never print the exception.
  console.error('Cannot authorize the RedAgent side window. Check Edge, the local service, and the launch token.')
  process.exitCode = 1
})
