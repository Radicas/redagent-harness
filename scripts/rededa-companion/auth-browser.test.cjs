/** Uses isolated fixture servers and new temporary profiles; never reads or launches the user's Edge profile. */
'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createServer } = require('node:http')
const { mkdtemp, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { execFile }=require('node:child_process')
const { promisify }=require('node:util')
const {binding,authorizedCookie,startGuest}=require('./auth-browser.cjs')
const exec=promisify(execFile)
test('derives the published RedEDA v1 identities from encoded browser paths',()=>{
  const host='http://127.0.0.1:3081/'
  const path='C:/Repos/EDA_Designs/RedEDADesign/123.rpcb'
  const expected='rededa-3e3c22de56e1a2c88a393ee2646566b643f37945a5b5c85e2a8618a37bb3aaed'
  assert.equal(binding(`${host}#rededaDesign=${encodeURIComponent(path)}`).id,expected)
  assert.equal(binding(`${host}#rededaDesign=${encodeURIComponent(path.replaceAll('/','\\').toUpperCase())}`).id,expected)
  assert.equal(binding(`${host}#rededaDesign=${encodeURIComponent('D:/设计%41.rpcb')}`).id,
    'rededa-8a4fe89e9040fd2b277597bef3dd6292a116fd22d6d5175bff3c3462d99c34fc')
})
test('binds the exact controller execution without treating encoded path characters as parameters',()=>{
  const link='http://127.0.0.1:3081/#rededaDesign='+encodeURIComponent('C:/Repos/EDA_Designs/RedEDADesign/123.rpcb')
  const routed=binding(link+'&rededaController=controller%2DB')
  assert.equal(routed.id,'rededa-1c76bce51abb27c92c8f3bafa7b39b468eb6f234f2d58f4d9e68b4bb4b5e565f')
  assert.equal(routed.designId,binding(link).id)
  assert.equal(routed.cookie,binding(link).cookie)
  assert.equal(binding(link.replace('123.rpcb','a%26rededaController%3Dx.rpcb')).name,'a&rededaController=x.rpcb')
  for(const suffix of ['','%0A','A%26B','x&rededaController=y','x&token=test','a'.repeat(129)]) {
    assert.throws(()=>binding(link+'&rededaController='+suffix))
  }
})
test('reject credentials, nonlocal URLs and non-design paths',()=>{
  for(const value of ['http://example.org/#rededaDesign=C%3A%2Fdemo.rpcb','http://127.0.0.1/?token=test#rededaDesign=C%3A%2Fdemo.rpcb','http://127.0.0.1/#rededaDesign=relative.rpcb']) assert.throws(()=>binding(value))
})
test('dedicated cookie authenticates guest; only a unique verified design window is accepted', {skip:process.platform!=='win32'},async()=>{
  const profile=await mkdtemp(join(tmpdir(),'rededa-auth-test-'))
  let exchanges=0,foreignHits=0,leaked=false
  const foreign=createServer((req,res)=>{foreignHits++;leaked ||= !!req.headers.cookie;res.end('fixture')});await new Promise(r=>foreign.listen(0,'127.0.0.1',r));const other=`http://127.0.0.1:${foreign.address().port}/`
  let target
  const srv=createServer((req,res)=>{
    if(req.url==='/?token=fixture-only'){exchanges++;res.writeHead(303,{Location:'/','Set-Cookie':`${target.cookie}=test; Path=/; HttpOnly; Max-Age=120`});res.end();return}
    if(req.url==='/redirect'){res.writeHead(302,{Location:other});res.end();return}
    if(!req.headers.cookie?.includes(`${target.cookie}=test`)){res.writeHead(401);res.end();return}
    res.writeHead(200,{'Content-Type':'text/html'});res.end(`<title>fixture</title><script>document.documentElement.dataset.rededaSession=${JSON.stringify(target.id)}</script>`)
  });await new Promise(r=>srv.listen(0,'127.0.0.1',r));target=binding(`http://127.0.0.1:${srv.address().port}/#rededaDesign=C%3A%2Fdemo.rpcb`)
  try{
    await assert.rejects(authorizedCookie(target,'',profile));await authorizedCookie(target,'fixture-only',profile)
    target=binding(target.url.href+'&rededaController=controller-B')
    const cookie=await authorizedCookie(target,'',profile);assert.equal(exchanges,1)
    let stop;const stopped=new Promise(r=>{stop=r})
    await startGuest(target,cookie,async(meta,page)=>{
      assert.equal(page.url(),target.url.href)
      assert.equal(await page.evaluate(()=>document.documentElement.dataset.rededaSession),target.id)
      // The early init script marks the document notranslate and aligns its language before load.
      assert.equal(await page.evaluate(()=>document.documentElement.getAttribute('translate')),'no')
      assert.ok(await page.evaluate(()=>document.documentElement.classList.contains('notranslate')))
      assert.ok(Number.isSafeInteger(meta.pid)&&meta.pid>0)
      await page.evaluate(async u=>{try{await fetch(u,{credentials:'include',mode:'no-cors'})}catch{}},other)
      await page.evaluate(async()=>{try{await fetch('/redirect',{credentials:'include',mode:'no-cors'})}catch{}})
      assert.equal(foreignHits,0);assert.equal(leaked,false)
      const ctx=page.context();await page.evaluate(()=>window.open('about:blank'));await page.waitForTimeout(200);assert.equal(ctx.pages().length,1)
      const {stdout}=await exec('pwsh',['-NoProfile','-Command',`Add-Type -Path $env:REDEDA_TEST_CS; [RededaWindows]::CompanionWindow([uint32]${meta.pid}) -ne 0; [RededaWindows]::CompanionWindow([uint32]0) -eq 0`],{env:{...process.env,REDEDA_TEST_CS:join(__dirname,'window-native.cs')}});assert.deepEqual(stdout.trim().split(/\s+/),['True','True'])
      // The web app owns document.title and clears the binding dataset when its retained session flickers;
      // window identity is the guest process, so those title changes must not drop the companion.
      await page.evaluate(()=>{document.title='RedEDA';delete document.documentElement.dataset.rededaSession})
      const {stdout:after}=await exec('pwsh',['-NoProfile','-Command',`Add-Type -Path $env:REDEDA_TEST_CS; [RededaWindows]::CompanionWindow([uint32]${meta.pid}) -ne 0`],{env:{...process.env,REDEDA_TEST_CS:join(__dirname,'window-native.cs')}});assert.equal(after.trim(),'True')
      stop()
    },stopped)
  }finally{await new Promise(r=>srv.close(r));await new Promise(r=>foreign.close(r));await rm(profile,{recursive:true,force:true,maxRetries:4})}
})
