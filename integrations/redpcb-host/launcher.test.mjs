import assert from 'node:assert/strict'
import { mkdtemp, writeFile, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname, basename } from 'node:path'
import test from 'node:test'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import * as launcher from './launcher.js'
import { executionId, rededaDesignIdentity } from './identity.mjs'

const { createLauncher } = launcher

test('fast readiness evidence requires exact server PID, TCP LISTEN and numeric IPv4 loopback', {skip:process.platform!=='win32'}, async()=>{
  const source=fileURLToPath(new URL('./launcher.ps1',import.meta.url))
  const command=`. $env:REDPCB_PROBE
$rows=@('  TCP  0.0.0.0:1900  0.0.0.0:0  LISTENING  123','  TCP  127.0.0.1:3010  127.0.0.1:4900  ESTABLISHED  123','  TCP  127.0.0.1:1900  0.0.0.0:0  LISTENING  1234')
[bool](Find-OwnedLoopbackListener $rows 123)
[bool](Find-OwnedLoopbackListener $rows 1234)
$null -eq (Find-OwnedLoopbackListener @('  TCP 127.0.0.1:2000 0.0.0.0:0 INCONNU 123') 123)
[bool](Find-OwnedLoopbackListener @('  TCP 127.0.0.1:0 0.0.0.0:0 LISTENING 123') 123)
[bool](Find-OwnedLoopbackListener @('  TCP 127.0.0.1:1900 0.0.0.0:0 LISTENING 123') 123 1901)
if (Get-Command Find-LatestHomeResponderPort -ErrorAction SilentlyContinue) {
  Find-LatestHomeResponderPort @('Add service: HomeIpcResponder:123 [Home]','Add service: HomeIpcResponder:456 [Home]')
} else { 'MISSING' }
if (Get-Command Test-HomeResponderListener -ErrorAction SilentlyContinue) {
  [bool](Test-HomeResponderListener @([pscustomobject]@{Id=123}) 1900 @('  TCP 127.0.0.1:1900 0.0.0.0:0 LISTENING 123'))
} else { 'MISSING' }`
  const {stdout}=await promisify(execFile)('pwsh',['-NoProfile','-NonInteractive','-Command',command],{env:{...process.env,REDPCB_PROBE:source},timeout:15000})
  assert.deepEqual(stdout.trim().split(/\s+/u),['False','True','True','False','False','456','True'])
})

test('cold native launch starts HOME, waits for its responder, then starts RedPCB', async()=>{
  assert.equal(typeof launcher.createNativeAction,'function')
  const events=[]
  const run=launcher.createNativeAction({
    platform:'win32',
    install:async()=>({
      exe:'C:/RedEDA/3.0/RedECAD/red_pcb.exe',root:'C:/RedEDA/3.0/RedECAD',args:['--input','{file_path}'],env:{REDEDA_HOME:'fixture'},
      homeExe:'C:/RedEDA/3.0/HOME/RedEDA.exe',homeRoot:'C:/RedEDA/3.0/HOME',
    }),
    observe:async(action,path,_signal,pid,homeExe)=>{
      events.push(['observe',action,path,pid,homeExe])
      if(action==='lookup')return {status:'unavailable',reason:'not_open'}
      if(action==='home-lookup')return {status:'unavailable',reason:'home_not_running'}
      if(action==='home-wait')return {status:'ready'}
      return {status:'ready',designPath:path}
    },
    start:async spec=>{
      events.push(['start',spec.exe,spec.args])
      return spec.exe.endsWith('/RedEDA.exe')?101:202
    },
    environment:{SystemRoot:'C:/Windows'},
  })
  const path='C:/work/board.rpcb'
  assert.deepEqual(await run('open',path),{status:'ready',designPath:path})
  assert.deepEqual(events,[
    ['observe','lookup',path,0,undefined],
    ['observe','home-lookup','',0,'C:/RedEDA/3.0/HOME/RedEDA.exe'],
    ['start','C:/RedEDA/3.0/HOME/RedEDA.exe',[]],
    ['observe','home-wait','',101,'C:/RedEDA/3.0/HOME/RedEDA.exe'],
    ['start','C:/RedEDA/3.0/RedECAD/red_pcb.exe',['--input',path]],
    ['observe','open',path,202,undefined],
  ])
})

test('only a new PCB receives the assigned engineer route, independent of companion publication', async () => {
  const path = "C:/Boards/测试 A#%'(b).rpcb"
  const { id: designId } = await rededaDesignIdentity(path)
  const controllerId = 'session-2'
  const childId = executionId(designId, controllerId)
  const route = { designId, controllerId, childId, isCurrent: () => true }
  const starts = []
  const environment = { REDAGENT_NATIVE_PCB: '1', REDAGENT_DESIGN_URL: 'stale', REDAGENT_PANEL: '1', DSH_HOME: 'not-forwarded' }
  let existing = false
  const run = launcher.createNativeAction({
    platform: 'win32', environment,
    install: async () => ({ exe: 'pcb.exe', args: [], homeExe: 'home.exe' }),
    observe: async action => {
      if (action === 'lookup' && !existing) return { reason: 'not_open' }
      if (action === 'home-lookup') return { reason: 'home_not_running' }
      return { status: 'ready', designPath: path }
    },
    start: async spec => starts.push(spec.env),
  })
  const url = 'http://127.0.0.1:3081/#rededaDesign=C%3A%2FBoards%2F%E6%B5%8B%E8%AF%95%20A%23%25%27%28b%29.rpcb'
  for (const [child, suffix] of [[designId, '&rededaParent=session-2'], [childId, '&rededaController=session-2']]) {
    assert.equal((await run('open', path, undefined, undefined, { ...route, childId: child })).status, 'ready')
    assert.deepEqual(starts.splice(0), [{}, { REDAGENT_PANEL: '1', REDAGENT_REPLACE_COPILOT: '1',
      REDAGENT_WEBVIEW: '1', REDAGENT_DESIGN_URL: url + suffix }])
  }
  existing = true
  assert.equal((await run('open', path, undefined, undefined, route)).status, 'ready')
  assert.deepEqual(starts, [])
  existing = false
  for (const stale of [{ ...route, controllerId: 'other' }, { ...route, designId: childId }, { ...route, isCurrent: () => false }]) {
    assert.equal((await run('open', path, undefined, undefined, stale)).reason, 'engineer_route_mismatch')
    assert.deepEqual(starts, [])
  }
  let checks = 0
  const lostWhileWaiting = { ...route, isCurrent: () => ++checks === 1 }
  assert.equal((await run('open', path, undefined, undefined, lostWhileWaiting)).reason, 'engineer_route_mismatch')
  assert.deepEqual(starts.splice(0), [{}]) // HOME alone started.
  await run('open', path)
  environment.REDAGENT_NATIVE_PCB = '0'
  await run('open', path, undefined, undefined, route)
  assert.deepEqual(starts, [{}, {}, {}, {}])
})

test('a new blank board uses the existing engineer address before a design file is published', { skip: process.platform !== 'win32' }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'redpcb-embedded-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const designPath = join(root, 'test board.rpcb')
  const { id: designId } = await rededaDesignIdentity(designPath)
  const engineerRoute = { designId, childId: designId, controllerId: 'home', isCurrent: () => true }
  const starts = []
  const launch = createLauncher(launcher.createNativeAction({
    platform: 'win32', environment: { REDAGENT_NATIVE_PCB: '1' },
    install: async () => ({ exe: 'pcb.exe', args: ['{file_path}'] }),
    observe: async action => action === 'lookup' ? { reason: 'not_open' } : { status: 'ready', designPath },
    start: async spec => {
      starts.push(spec.env.REDAGENT_DESIGN_URL)
      await writeFile(spec.args[0], 'test board', { flag: 'wx' })
      return 123
    },
  }))
  const request = { action: 'create', designPath, engineerRoute }
  assert.deepEqual(await launch({ ...request, engineerRoute: { ...engineerRoute, isCurrent: () => false } }),
    { status: 'unavailable', reason: 'engineer_route_mismatch' })
  assert.equal((await launch(request)).status, 'ready')
  assert.equal((await launch(request)).reason, 'already_exists')
  assert.deepEqual(starts, [`http://127.0.0.1:3081/#rededaDesign=${encodeURIComponent(designPath.replaceAll('\\', '/'))}&rededaParent=home`])
})

test('native launch reuses a ready HOME and waits for an existing HOME startup without duplicating it', async()=>{
  for(const homeState of ['ready','home_starting']){
    const starts=[],observed=[]
    const run=launcher.createNativeAction({
      platform:'win32',environment:{},
      install:async()=>({exe:'pcb.exe',root:'pcb',args:['{file_path}'],env:{},homeExe:'home.exe',homeRoot:'home'}),
      observe:async(action,path)=>{
        observed.push(action)
        if(action==='lookup')return {status:'unavailable',reason:'not_open'}
        if(action==='home-lookup')return homeState==='ready'?{status:'ready'}:{status:'unavailable',reason:homeState}
        if(action==='home-wait')return {status:'ready'}
        return {status:'ready',designPath:path}
      },
      start:async spec=>{starts.push(spec.exe);return 303},
    })
    assert.equal((await run('open','C:/work/existing.rpcb')).status,'ready')
    assert.deepEqual(starts,['pcb.exe'])
    assert.deepEqual(observed,homeState==='ready'?['lookup','home-lookup','open']:['lookup','home-lookup','home-wait','open'])
  }
})

test('failed HOME readiness never starts RedPCB', async()=>{
  const starts=[]
  const run=launcher.createNativeAction({
    platform:'win32',environment:{},
    install:async()=>({exe:'pcb.exe',root:'pcb',args:['{file_path}'],env:{},homeExe:'home.exe',homeRoot:'home'}),
    observe:async action=>{
      if(action==='lookup')return {status:'unavailable',reason:'not_open'}
      if(action==='home-lookup')return {status:'unavailable',reason:'home_not_running'}
      return {status:'unavailable',reason:'home_not_ready'}
    },
    start:async spec=>{starts.push(spec.exe);return 404},
  })
  assert.deepEqual(await run('open','C:/work/existing.rpcb'),{status:'unavailable',reason:'home_not_ready'})
  assert.deepEqual(starts,['home.exe'])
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
