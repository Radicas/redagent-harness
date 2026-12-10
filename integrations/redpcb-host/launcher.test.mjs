import assert from 'node:assert/strict'
import { mkdtemp, writeFile, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname, basename } from 'node:path'
import test from 'node:test'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { createLauncher } from './launcher.js'

test('fast readiness evidence requires exact server PID, TCP LISTEN and numeric IPv4 loopback', {skip:process.platform!=='win32'}, async()=>{
  const source=fileURLToPath(new URL('./launcher.ps1',import.meta.url))
  const command=`. $env:REDPCB_PROBE
$rows=@('  TCP  0.0.0.0:1900  0.0.0.0:0  LISTENING  123','  TCP  127.0.0.1:3010  127.0.0.1:4900  ESTABLISHED  123','  TCP  127.0.0.1:1900  0.0.0.0:0  LISTENING  1234')
[bool](Find-OwnedLoopbackListener $rows 123)
[bool](Find-OwnedLoopbackListener $rows 1234)
$null -eq (Find-OwnedLoopbackListener @('  TCP 127.0.0.1:2000 0.0.0.0:0 INCONNU 123') 123)
[bool](Find-OwnedLoopbackListener @('  TCP 127.0.0.1:0 0.0.0.0:0 LISTENING 123') 123)`
  const {stdout}=await promisify(execFile)('pwsh',['-NoProfile','-NonInteractive','-Command',command],{env:{...process.env,REDPCB_PROBE:source},timeout:15000})
  assert.deepEqual(stdout.trim().split(/\s+/u),['False','True','True','False'])
})

// A fixture stands in for RedPCB; the production no-clobber publication still uses the real filesystem.
async function fixture(t, launch) {
  const root = await mkdtemp(join(tmpdir(), 'redpcb-launch-test-'))
  t.after(() => rm(root, {recursive:true, force:true}))
  const target = join(root, 'board one.rpcb')
  const invoke = createLauncher(launch)
  return { target, root, invoke: action => invoke({action, designPath:target}) }
}

test('creates with one native launch at the published path', async t => {
  const seen = []
  const f = await fixture(t, async (action, path) => {
    seen.push([action,path]); await writeFile(path, 'native test result')
    return {status:'ready', designPath:path}
  })
  assert.equal((await f.invoke('create')).status, 'ready')
  assert.deepEqual(seen, [['open', f.target]])
  assert.equal(await readFile(f.target,'utf8'),'native test result')
  assert.deepEqual(await readdir(f.root),[basename(f.target)])
})

test('different designs never overlap native launches and a cancelled waiter opens nothing', {skip:process.platform!=='win32'}, async t=>{
  const dir=await mkdtemp(join(tmpdir(),'redpcb-queue-'));t.after(()=>rm(dir,{recursive:true,force:true}))
  const file=n=>join(dir,`${n}.rpcb`)
  for(const n of ['a','b','c'])await writeFile(file(n),'fixture')
  const first=Promise.withResolvers(), release=Promise.withResolvers(), calls=[]
  const invoke=createLauncher(async (_,path)=>{calls.push(basename(path));if(path===file('a')){first.resolve();await release.promise}return {status:'ready',designPath:path}})
  const a=invoke({action:'open',designPath:file('a')});await first.promise
  const cancel=new AbortController();const b=invoke({action:'open',designPath:file('b'),signal:cancel.signal}); const c=invoke({action:'open',designPath:file('c')})
  await new Promise(r=>setImmediate(r));cancel.abort();release.resolve()
  assert.equal((await a).status,'ready');assert.equal((await b).reason,'aborted');assert.equal((await c).status,'ready');assert.deepEqual(calls,['a.rpcb','c.rpcb'])
})

test('full native wait queue rejects excess work, and the same target is not enqueued twice', {skip:process.platform!=='win32'}, async t=>{
  const dir=await mkdtemp(join(tmpdir(),'redpcb-cap-'));t.after(()=>rm(dir,{recursive:true,force:true}))
  const files=Array.from({length:10},(_,i)=>join(dir,`${i}.rpcb`));await Promise.all(files.map(f=>writeFile(f,'fixture')))
  const entered=Promise.withResolvers(), release=Promise.withResolvers()
  const launch=createLauncher(async (_,path)=>{entered.resolve();await release.promise;return {status:'ready',designPath:path}})
  const invoke=designPath=>launch({action:'open',designPath});const first=invoke(files[0]);await entered.promise
  assert.equal((await invoke(files[0])).reason,'launch_in_progress')
  const queued=files.slice(1,9).map(invoke);await new Promise(r=>setImmediate(r))
  const overflow=await invoke(files[9]);release.resolve();assert.equal(overflow.reason,'launcher_busy');assert.ok((await Promise.all([first,...queued])).every(r=>r.status==='ready'))
})

test('refuses an existing target without launching and never reports an older file as created', async t => {
  let runs=0
  const f=await fixture(t, async (_,path)=>{runs++;return {status:'ready',designPath:path}})
  await writeFile(f.target,'concurrent')
  assert.equal((await f.invoke('create')).reason,'already_exists');assert.equal(await readFile(f.target,'utf8'),'concurrent')
  assert.equal(runs,0)
  assert.equal((await f.invoke('open')).status,'ready')
  const delayed=await fixture(t, async (_,path)=>{setTimeout(()=>{void writeFile(path,'native result')},80);return {status:'ready',designPath:path}})
  assert.equal((await delayed.invoke('create')).status,'ready')
  assert.equal(await readFile(delayed.target,'utf8'),'native result')
})

test('refuses DOS device paths or relative names before invoking the native product', async () => {
  const invoke=createLauncher(()=>{throw Error('unexpected native launch')})
  for (const path of ['C:/work/CON.rpcb','C:/work/LPT1.rpcb','C:/work/NUL/test.rpcb','../board.rpcb']) {
    assert.equal((await invoke({action:'create',designPath:path})).reason,'invalid_path')
  }
})

test('rejects unverified non-ASCII creation without starting an editor or preparing any files', async t=>{
  const f=await fixture(t,()=>{throw Error('unexpected native launch')})
  const invoke=createLauncher(()=>{throw Error('unexpected native launch')})
  const r=await invoke({action:'create',designPath:join(f.root,'电路板.rpcb')})
  assert.equal(r.reason,'unsupported_native_create_path');assert.deepEqual(await readdir(f.root),[])
})

test('missing or empty opening targets and ambiguous native outcomes never produce a ready result',async t=>{
  const f=await fixture(t, async(_,path)=>({status:'unavailable',reason:'ambiguous',designPath:path}))
  assert.equal((await f.invoke('open')).reason,'not_found'); await writeFile(f.target,'');assert.equal((await f.invoke('open')).reason,'invalid_file')
  await writeFile(f.target,'valid fixture');assert.equal((await f.invoke('open')).reason,'ambiguous')
})
