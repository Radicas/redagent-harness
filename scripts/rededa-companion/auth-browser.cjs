/** Own the isolated Edge guest app and authenticate it without passing credentials in a URL or process arguments. */
'use strict'
const { createRequire } = require('node:module')
const { resolve, join, win32 } = require('node:path')
const fs = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { createHash, randomUUID } = require('node:crypto')
const { once } = require('node:events')
const { chromium } = createRequire(resolve(__dirname, '../../apps/web/package.json'))('playwright')

function binding(address) {
  const url = new URL(address)
  const prefix = '#rededaDesign='
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password || url.pathname !== '/' || url.search || !url.hash.startsWith(prefix)) throw Error('invalid design URL')
  const parts = url.hash.slice(prefix.length).split('&')
  const path = decodeURIComponent(parts[0]).replaceAll('\\', '/')
  if (!/^[a-z]:\/(?:[^/]+\/)*[^/]+\.rpcb$/iu.test(path) || path.split('/').slice(1).some(p=> /[\u0000-\u001f<>:"|?*]|[. ]$/u.test(p))) throw Error('invalid design path')
  const designId = 'rededa-' + createHash('sha256').update('rededa-design:v1:' + path.toLowerCase()).digest('hex')
  let id = designId
  if (parts.length > 1) {
    const key = 'rededaController='
    if (parts.length !== 2 || !parts[1].startsWith(key)) throw Error('invalid design URL')
    const controllerId = decodeURIComponent(parts[1].slice(key.length))
    if (!/^[A-Za-z0-9_-]{1,128}$/u.test(controllerId)) throw Error('invalid controller')
    id = 'rededa-' + createHash('sha256').update(`rededa-execution:v1:${designId}:${controllerId}`).digest('hex')
  }
  return {url, id, designId, name: win32.basename(path), cookie: 'dsh-auth-' + createHash('sha256').update(url.host).digest('base64url')}
}

// Only this new, auth-only data directory persists. Never import a personal or previous app profile.
async function authorizedCookie(target, token, profile) {
  const root = target.url.origin + '/'
  const ctx = await chromium.launchPersistentContext(profile, {channel:'msedge', headless:true, args:['--disable-sync','--disable-extensions']})
  try {
    const get = opts => ctx.request.get(root, {maxRedirects:0,timeout:10000,...opts})
    const probe = await get()
    if (probe.status() === 401 && token) {
      if ((await get({params:{token}})).status() !== 303 || (await get()).status() !== 200) throw Error('authorization failed')
    } else if (probe.status() !== 200) throw Error('authorization required')
    const cookies = (await ctx.cookies(root)).filter(c => c.name === target.cookie && c.domain === '127.0.0.1' && c.path === '/' && c.httpOnly)
    if (cookies.length !== 1) throw Error('missing isolated credential')
    return cookies[0]
  } finally { await ctx.close() }
}

async function startGuest(target, cookie, onReady, stop) {
  const run = randomUUID()
  const blank = `data:text/html,<title>RedEDA-${run}</title>`
  const dir = await fs.mkdtemp(join(tmpdir(),'rededa-guest-'))
  let ctx
  try {
    ctx = await chromium.launchPersistentContext(dir, {channel:'msedge',headless:false,viewport:null,serviceWorkers:'block',ignoreDefaultArgs:['about:blank'],args:['--guest','--disable-sync','--disable-extensions','--disable-background-mode','--disable-translate','--app='+blank]})
    const pages = ctx.pages().filter(p => p.url() === blank)
    if (pages.length !== 1 || ctx.pages().length !== 1) throw Error('ambiguous startup page')
    const page = pages[0]
    // Suppress Edge's translate offer before the page loads: Edge decides at load completion, so a
    // post-load marker is too late. Inject notranslate and align the document language with the user's
    // locale at document start on every frame (the served lang="en" attribute is the offer's trigger).
    await ctx.addInitScript(() => {
      const mark = () => {
        const e = document.documentElement
        if (!e) return false
        e.setAttribute('translate', 'no')
        e.classList.add('notranslate')
        const lang = navigator.language || 'zh-CN'
        if (e.getAttribute('lang') !== lang) e.setAttribute('lang', lang)
        if (document.head && !document.head.querySelector('meta[name="google"][content="notranslate"]')) {
          const m = document.createElement('meta'); m.setAttribute('name', 'google'); m.setAttribute('content', 'notranslate'); document.head.appendChild(m)
        }
        return true
      }
      if (!mark()) { const obs = new MutationObserver(() => { if (mark()) obs.disconnect() }); obs.observe(document, { childList: true, subtree: true }) }
    })
    const guestSession = await ctx.newCDPSession(page)
    // Park the startup window off-screen so the blank guest never flashes on the desktop before the
    // follower docks it beside the editor; the follower brings it on-screen once the page is verified.
    const {windowId} = await guestSession.send('Browser.getWindowForTarget')
    await guestSession.send('Browser.setWindowBounds',{windowId,bounds:{windowState:'normal',left:-32000,top:-32000,width:400,height:600}})
    let terminate
    const done = new Promise(r=>{terminate=r})
    ctx.on('page', p=>{if(p!==page) void p.close().catch(()=>{})})
    ctx.on('close',terminate);page.on('close',terminate);page.on('crash',terminate)
    // Requests to other origins, including other loopback ports, must never receive the local account cookie.
    await ctx.route('**/*',route=>{
      const req=route.request(), u=new URL(req.url())
      if (u.origin!==target.url.origin) return route.abort()
      if (req.isNavigationRequest()) {
        let frame; try { frame=req.frame() } catch { return route.abort() }
        if(frame===page.mainFrame() && (u.pathname!=='/' || u.search)) return route.abort()
      }
      return route.continue()
    })
    await ctx.routeWebSocket('**/*',route=>{
      const u=new URL(route.url()); if(u.protocol==='ws:' && u.host===target.url.host)route.connectToServer();else route.close()
    })
    // Edge guest windows run off the record, distinct from Chromium's default context cookie jar.
    // Network-layer filtering covers redirect hops too (Playwright's route handler sees only the first request).
    await guestSession.send('Network.enable')
    await guestSession.send('Network.setBlockedURLs',{urlPatterns:[
      {urlPattern:target.url.origin+'/*',block:false}, {urlPattern:'ws://'+target.url.host+'/*',block:false},
      ...['http','https','ws','wss'].map(protocol=>({urlPattern:`${protocol}://*:*/*`,block:true})),
    ]})
    const installed = await guestSession.send('Network.setCookie',{url:target.url.origin+'/',name:cookie.name,value:cookie.value,path:'/',httpOnly:true,sameSite:cookie.sameSite})
    if (!installed.success) throw Error('guest authorization failed')
    await page.goto(target.url.href,{waitUntil:'domcontentloaded'})
    await page.waitForFunction(({href,id})=>location.href===href && document.documentElement.dataset.rededaSession===id,{href:target.url.href,id:target.id},{timeout:30000})
    // translate="no" + notranslate suppress Edge's own translate offer (Chromium's Translate feature is
    // already disabled). The web app owns document.title; window identity is the dedicated guest process,
    // so no title marker is minted here and the app's title changes never break the follower's tracking.
    await page.evaluate(()=>{
      const noTranslate=()=>{const e=document.documentElement;if(e.getAttribute('translate')!=='no')e.setAttribute('translate','no');if(!e.classList.contains('notranslate'))e.classList.add('notranslate')}
      new MutationObserver(noTranslate).observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['translate','class']});noTranslate()
    })
    const cdp=await ctx.browser().newBrowserCDPSession()
    const processInfo=(await cdp.send('SystemInfo.getProcessInfo')).processInfo.filter(p=>p.type==='browser')
    if(processInfo.length!==1 || !Number.isSafeInteger(processInfo[0].id))throw Error('ambiguous guest owner')
    page.on('framenavigated',frame=>{if(frame===page.mainFrame() && frame.url()!==target.url.href)terminate()})
    await onReady({pid:processInfo[0].id},page)
    await Promise.race([done,stop])
  } finally {
    if(ctx)await ctx.close().catch(()=>{})
    await fs.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200})
  }
}

async function main() {
  const target=binding(process.argv[2]),token=process.env.REDEDA_COMPANION_TOKEN
  delete process.env.REDEDA_COMPANION_TOKEN
  // Never launch Chromium with a token-bearing environment, even in its short headless authentication phase.
  const profile=join(process.env.LOCALAPPDATA,'RedEDA','Companion','auth-v2',target.url.port||'80',target.designId)
  const stop=Promise.race([once(process.stdin,'end'),once(process,'SIGINT'),once(process,'SIGTERM')]);process.stdin.resume()
  let stopped=false
  void stop.then(()=>{stopped=true})
  const cookie=await authorizedCookie(target,token,profile)
  if(stopped)return
  try { await startGuest(target,cookie,meta=>{if(!stopped)process.stdout.write(JSON.stringify(meta)+'\n')},stop) }
  finally {process.stdin.destroy()}
}
if(require.main===module)main().catch(()=>{console.error('RedEDA guest could not authorize or verify the bound local page. Check Edge, the service, and companion authorization.');process.stdin.destroy();process.exitCode=1})
module.exports={binding,authorizedCookie,startGuest}
