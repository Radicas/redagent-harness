import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { registerProjectTool, resolveProjectPath } from './project-tool.js'
import { registerDesignTool } from './tool.js'
import { rededaDesignIdentity } from './identity.mjs'
import * as plugin from './index.js'

const check = { action:'create', name:'demo' }
const cwd = 'D:\\Root'
test('paths default to the live cwd and support an explicit directory or complete file path', () => {
  for (const [args, target] of [
    [check, 'D:\\Root\\demo.rpcb'],
    [{ ...check, directory:'child' }, 'D:\\Root\\child\\demo.rpcb'],
    [{ ...check, directory:'C:/other' }, 'C:\\other\\demo.rpcb'],
    [{ action:'open', path:'../other/new.rpcb' }, 'D:\\other\\new.rpcb'],
    [{ action:'open', path:'C:/my design/new.RPCB' }, 'C:\\my design\\new.RPCB'],
  ]) assert.equal(resolveProjectPath(cwd,args),target)
  for (const args of [ {}, {action:'create'}, {...check,path:'a.rpcb'}, {...check,sessionId:'other'},
    {...check,name:'../bad'}, {...check,name:'NUL'}, {...check,name:'A.'}, {...check,name:'CON .rpcb'}, {...check,name:'CONIN$.rpcb'}, {...check,name:'bad:alt'}, {...check,name:'pic.bmp'},
    {...check,directory:'D:relative'}, {...check,directory:'\\root-relative'}, {...check,directory:'//srv/share'},
    {action:'create',path:'x.rpcb/..'}, {action:'open',path:'\\\\?\\D:\\a.rpcb'}, {action:'open',path:'a.exe'},
  ]) assert.throws(()=>resolveProjectPath(cwd,args))
  assert.throws(()=>resolveProjectPath('relative',check))
})

function mount(opts = {}) {
  let registry
  const live=new Map(), working={cwd:''}, policy={mode:'danger-full-access'}, calls=[]
  const ctx={get:()=>({request:async()=>'allowed-once'}),agents:{get:id=>live.get(id)},tools:{include:r=>{registry=r;return ()=>{registry=undefined}}},effect:fn=>fn(),workingDirectory:{get:()=>working.cwd},sandboxPolicy:{resolve:()=>policy}}
  const agent={id:'main',session:{id:'main',header:{}}}; live.set(agent.id,agent)
  registerProjectTool(ctx,{
    reserve:async()=>async()=>{},
    launch:async req=>{calls.push('launch');return {status:'ready',designPath:req.designPath}},
    attach:async req=>{calls.push('attach');return {status:'ready',mode:'child',workspaceId:'workspace',sessionId:(await rededaDesignIdentity(req.designPath)).id,parentSessionId:req.agent.id}}, ...opts,
  })
  const exec=(args,a=agent,signal=new AbortController().signal)=>registry.get('rededa_project',agent).execute(args,{agent:a, signal})
  return {registry,agent,live,ctx,working,policy,calls,exec}
}

test('only a genuine full-access main agent can launch projects, even if a cached tool definition is called',async()=>{
  const {registry,agent,live,policy,calls}=mount(); const t=registry.get('rededa_project',agent); assert.ok(t)
  for (const fake of [{id:agent.id,session:agent.session},undefined, ...[{id:'rededa-'+ '0'.repeat(64),header:{}},{id:'delegated',header:{origin:'subagent'}},{id:'side',header:{origin:'side'}}].map(({id,header})=>{const a={id,session:{id,header}};live.set(id,a);return a})]) {
    assert.equal(registry.get('rededa_project',fake),undefined);assert.equal((await t.execute(check,{agent:fake})).reason,'not_controller')
  }
  for(const mode of ['read-only','workspace-write',undefined]){policy.mode=mode;assert.equal((await t.execute(check,{agent})).reason,'permission_required')}
  assert.deepEqual(calls,[])
})

test('no decision authorizes a reservation, native launch or handoff except allowed-once', {skip:process.platform!=='win32'}, async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'rededa-no-grant-'));t.after(()=>rm(dir,{recursive:true,force:true}))
  const m=mount({reserve:async()=>assert.fail('reserved without approval')});m.working.cwd=dir
  for(const decision of ['rejected','cancelled','unavailable',undefined]){
    m.ctx.get=()=>decision===undefined?undefined:{request:async req=>{assert.equal(req.agent,m.agent);assert.ok(req.reason.includes(path.join(dir,'demo.rpcb')));return decision}}
    assert.equal((await m.exec(check)).reason,'not_approved');assert.deepEqual(m.calls,[])
  }
})

test('Full access stands in for the launch confirmation while a rejected ask still blocks', {skip:process.platform!=='win32'}, async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'rededa-full-access-'));t.after(()=>rm(dir,{recursive:true,force:true}))
  const launched=[]
  const launch=async({designPath})=>{launched.push(designPath);await writeFile(designPath,'fixture',{flag:'wx'});return {status:'ready',designPath}}
  const granted=mount({launch});granted.working.cwd=dir
  granted.ctx.get=()=>({overrideOf:()=> 'never',request:async()=>assert.fail('asked under Full access')})
  assert.equal((await granted.exec(check)).status,'ready');assert.equal(launched.length,1);assert.deepEqual(granted.calls,['attach'])
  const rejected=mount({launch});rejected.working.cwd=dir
  rejected.ctx.get=()=>({overrideOf:()=> 'ask',request:async()=>'rejected'})
  assert.equal((await rejected.exec({action:'create',name:'other'})).reason,'not_approved');assert.deepEqual(rejected.calls,[])
})

test('an explicit pair returns separate outcomes without repeating a successful board', {skip:process.platform!=='win32'}, async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'rededa-pair-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const created=[]; const m=mount({launch:async({designPath})=>{created.push(designPath);await writeFile(designPath,'fixture',{flag:'wx'});return {status:'ready',designPath}}});m.working.cwd=dir
  assert.equal((await m.exec({action:'create',names:['a','A.rpcb']})).reason,'invalid_path_or_arguments'); assert.deepEqual(created,[])
  const b=path.join(dir,'b.rpcb');await writeFile(b,'existing')
  const result=await m.exec({action:'create',names:['a','b']});assert.equal(result.status,'partial');assert.deepEqual(result.projects.map(x=>x.status),['ready','unavailable']);assert.equal(result.projects[1].reason,'already_exists');assert.deepEqual(created,[path.join(dir,'a.rpcb')]);
})

test('the two design launches do not overlap, and the two child handoffs are kept distinct', {skip:process.platform!=='win32',timeout:3000}, async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'rededa-pair-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  let launching=0,launchPeak=0,attaching=0,peak=0
  const m=mount({launch:async({designPath})=>{++launching;launchPeak=Math.max(launchPeak,launching);await new Promise(done=>setImmediate(done));await writeFile(designPath,'fixture',{flag:'wx'});--launching;return {status:'ready',designPath}},
    attach:async({agent,designPath})=>{++attaching;peak=Math.max(peak,attaching);await new Promise(done=>setImmediate(done));--attaching;return {status:'ready',mode:'child',parentSessionId:agent.id,workspaceId:'w',sessionId:(await rededaDesignIdentity(designPath)).id}}});m.working.cwd=dir
  const out=await m.exec({action:'create',names:['first','second']});assert.equal(out.status,'ready');assert.equal(launchPeak,1);assert.equal(peak,1);assert.notEqual(out.projects[0].sessionId,out.projects[1].sessionId);assert.deepEqual(out.projects.map(p=>path.basename(p.designPath)),['first.rpcb','second.rpcb'])
})

test('path collisions, missing files and incomplete stages never report project ready', {skip:process.platform!=='win32'}, async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'rededa-project-tool-')); t.after(()=>rm(dir,{recursive:true,force:true})); await mkdir(path.join(dir,'sub')); const file=path.join(dir,'demo.rpcb'); await writeFile(file,'fixture');
  const m=mount(); m.working.cwd=dir
  assert.equal((await m.exec(check)).reason,'already_exists'); assert.equal((await m.exec({action:'open',name:'missing'})).reason,'not_found');assert.deepEqual(m.calls,[])
  assert.equal((await m.exec({action:'open',name:'demo'})).status,'ready');assert.deepEqual(m.calls,['launch','attach'])
  const fail=mount({launch:async()=>({status:'unavailable',reason:'launch_failed'})});fail.working.cwd=dir
  assert.equal((await fail.exec({action:'open',path:file})).status,'unavailable');assert.deepEqual(fail.calls,[])
  const late=mount({attach:async()=>({status:'unavailable',reason:'child_failed'})});late.working.cwd=dir
  assert.notEqual((await late.exec({action:'open',path:file})).status,'ready');assert.deepEqual(late.calls,['launch'])
  let released=false
  const offline=mount({reserve:async()=>{throw Error('busy')}});offline.working.cwd=dir
  assert.equal((await offline.exec({action:'open',path:file})).reason,'reservation_unavailable'); assert.deepEqual(offline.calls,[])
  const wrong=mount({reserve:async()=>async()=>{released=true},launch:async()=>({status:'ready',designPath:`${file}.other.rpcb`})});wrong.working.cwd=dir
  assert.equal((await wrong.exec({action:'open',path:file})).reason,'wrong_document');assert.equal(released,true);assert.deepEqual(wrong.calls,[])
  const aborted=await m.exec({action:'open',path:file},m.agent,AbortSignal.abort());assert.equal(aborted.reason,'cancelled')
})

test('native dispatch exposes launch only on the root, reserves the precise workspace design before launch and releases after attach', {skip:process.platform!=='win32'}, async t=>{
  const resolve=createRequire(new URL('../../packages/core/tools/package.json',import.meta.url)).resolve
  const load=name=>import(pathToFileURL(resolve(name)).href)
  const {Context}=await load('@deepseek-ai/cordis');const {default:Projection}=await load('@deepseek-ai/dsh-session-projection');const {default:SystemPrompt}=await load('@deepseek-ai/dsh-system-prompt');const {default:Tools}=await load('@deepseek-ai/dsh-tools');const native=await load('@deepseek-ai/dsh-tool-registry-native');const {executeToolFixture}=await load('@deepseek-ai/dsh-tool-testkit')
  const dir=await mkdtemp(path.join(tmpdir(),'rededa-project-registration-'));t.after(()=>rm(dir,{recursive:true,force:true})); const file=path.join(dir,'integration.rpcb');const id=(await rededaDesignIdentity(file)).id
  const ctx=new Context();t.after(()=>ctx.fiber.dispose());const root={id:'controller',session:{id:'controller',header:{}}},pcb={id,session:{id,header:{}}};const seq=[];let released=false
  ctx.provide('approval',{request:async()=>'allowed-once'});ctx.provide('agents',{get:key=>new Map([[root.id,root],[pcb.id,pcb]]).get(key)});ctx.provide('workingDirectory',{get:s=>{assert.equal(s,root.session);return dir}});ctx.provide('sandboxPolicy',{resolve:({session})=>{assert.equal(session,root.session);return {mode:'danger-full-access'}}});
  await ctx.plugin(Projection); await ctx.plugin(SystemPrompt,{});await ctx.plugin(Tools);await ctx.plugin(native)
  const f=ctx.plugin({inject:['tools','agents','workingDirectory','sandboxPolicy'],apply(inner){
    registerDesignTool(inner,()=>assert.fail());registerProjectTool(inner,{
      reserve:async designId=>{assert.equal(designId,id);seq.push('reserve');return async()=>{seq.push('release');released=true}},
      launch:async({action,designPath,signal})=>{assert.equal(designPath,file);assert.equal(action,'create');assert.ok(!signal.aborted);seq.push('launch');await writeFile(file,'test',{flag:'wx'});return {status:'ready',designPath}},
      attach:async({agent,designPath,signal})=>{assert.equal(agent,root);assert.equal(designPath,file);assert.ok(!signal.aborted);seq.push('attach');return {status:'ready',mode:'child',workspaceId:'fixture-workspace',sessionId:id,parentSessionId:root.id}},
    })
  }});await f
  assert.deepEqual(ctx.tools.getAll(root).map(t=>t.name),['rededa_project']);assert.deepEqual(ctx.tools.getAll(pcb).map(t=>t.name),['pcb_current_design'])
  const out=await executeToolFixture(ctx,{callId:'fixture',name:'rededa_project',arguments:{action:'create',name:'integration'},agent:root,signal:new AbortController().signal});assert.equal(out.isError,false);const value=JSON.parse(out.content[0].text);assert.equal(value.designPath,file);assert.equal(value.sessionId,id);assert.equal(value.mode,'child');assert.deepEqual(seq,['reserve','launch','attach','release']);assert.ok(released);await f.dispose();assert.equal(ctx.tools.get('rededa_project',root),undefined)
  // The production bundle still exposes the existing companion inspector on reduced profiles.
  const installed=ctx.plugin(plugin);await installed
  assert.equal(ctx.tools.get('rededa_project',root),undefined)
  assert.equal(ctx.tools.get('pcb_current_design',pcb).name,'pcb_current_design')
  let stateDomain, stateClosed=false
  const stateTables={controllers:new Map(),projects:new Map()}
  ctx.provide('storageDomain',{open:async spec=>{stateDomain=spec.name;return {table:name=>({
    get:key=>stateTables[name].get(key),entries:()=>stateTables[name].entries(),keys:()=>stateTables[name].keys(),get size(){return stateTables[name].size},
    put:async(key,value)=>stateTables[name].set(key,value),delete:async key=>stateTables[name].delete(key),deleteMany:async()=>0,
    update:async(key,change)=>{const next=change(stateTables[name].get(key));stateTables[name].set(key,next);return next},
  }),close:async()=>{stateClosed=true}}}})
  for(const required of ['workspaceRegistry','sessionPersistence','sessions','subagents'])ctx.provide(required,{})
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(stateDomain,'rededa_project_agents')
  assert.equal(ctx.tools.get('rededa_project',root).name,'rededa_project');assert.equal(ctx.tools.get('rededa_project',pcb),undefined)
  await installed.dispose();assert.equal(stateClosed,true);assert.equal(ctx.tools.get('rededa_project',root),undefined)
})
