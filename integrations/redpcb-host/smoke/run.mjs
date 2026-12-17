import {prepareMinLoop, validLoopImport} from '../min-loop.js'
import {summarize, inspectRejectedRectangle} from './report.mjs'
import {loadBusinessActions} from '../business-actions.js'
import {launchRedPcb} from '../launcher.js'
import {rededaDesignIdentity} from '../identity.mjs'
import {pcbAdapter} from '../adapters/pcb.js'
import {join,dirname,isAbsolute} from 'node:path'
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync,openSync,writeSync,fsyncSync,closeSync,existsSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {early} from './early.mjs'
import {middle} from './middle.mjs'
import {finish} from './finish.mjs'
const source=process.argv[3]
assert.ok(process.platform==='win32' && process.argv.length===4 && process.argv[2]==='--confirmed-fixture' && isAbsolute(source),
  'Requires explicit fixture authorization and an absolute netlist file')
const hash=p=>createHash('sha256').update(readFileSync(p)).digest('hex')
const expected='7080060d94ef25dba565b7f6f344e8aeb24588629cc3bc4991ef13e06148205f'
assert.equal(hash(source),expected)
const signal=AbortSignal.timeout(600000),prepared=await prepareMinLoop(source,loadBusinessActions({includeDevelopment:true}).get('pcb-min-loop'),signal)
assert.equal(prepared.status,'prepared')
const {designPath}=prepared,dir=dirname(designPath),input=join(dir,'input'),file=join(input,'netlist.txt');console.log(designPath)
assert.equal(hash(file),expected)
const fd=openSync(join(dir,'trace.jsonl'),'wx'),start=Date.now()
const events=[]
function log(data){
  const event={ms:Date.now()-start,...data}
  writeSync(fd,JSON.stringify(event)+'\n')
  fsyncSync(fd)
  if(data.event || data.step!==undefined)events.push(event)
}
let seq=0,last=-1,session,active=false,failed=false
const report=(step,data)=>{log({step,data});console.log('STEP',step,JSON.stringify(data).slice(0,400));last=Math.max(last,step)}
try{
log({event:'start',designPath,expected});const res=await launchRedPcb({action:'create',designPath,signal});assert.equal(res.status,'ready');const {id}=await rededaDesignIdentity(designPath)
let endpoint
for(let i=0;i<55&&!endpoint;i++){
 try{endpoint=await pcbAdapter.discover(id,signal)}catch(e){if(e.message!=='disconnected')throw e;await delay(2000)}
}
assert.equal(endpoint.designPath.replaceAll('/','\\'),designPath)
const {pid,generation}=endpoint;session=await pcbAdapter.open(endpoint,signal);log({event:'bound',id,pid,generation});console.log('bound',pid)
const once=new Set()
async function call(tool,args={}){
 assert.ok(!active&&!failed);assert.ok(session.tools.some(t=>t.rawName===tool),tool);signal.throwIfAborted()
 if(['import_netlist','ecad_file_exit_v1','ecad_file_save_v1','confirm_plc_ntl_comps','ecad_move_by_token_v1','ecad_rotate_by_token_v1','design_copper_merge_apply_v1','design_void_rectangle_create_sized_v2','export_gerber'].includes(tool)){assert.ok(!once.has(tool));once.add(tool)}
 if(tool==='ecad_file_exit_v1')assert.ok(once.has('ecad_file_save_v1'))
 const n=++seq;active=true;log({n,tool,args});console.log(n,tool)
 try{
  const preflight=tool==='import_netlist'?()=>validLoopImport(designPath,args,prepared.assignment.netlistV3Sha256):undefined
  const r=await session.call(tool,args,AbortSignal.any([signal,AbortSignal.timeout(90000)]),preflight)
  log({n,receipt:r})
  if(r.isError){
    failed=true
    const diagnostic=tool==='design_copper_rect_cc_create_v1'
      ? await inspectRejectedRectangle((name,input)=>session.call(name,input,AbortSignal.any([signal,AbortSignal.timeout(15000)])))
      : undefined
    if(['pdf_open','plctxt_usage'].includes(tool))failed=false
    throw Object.assign(Error('MCP '+tool),{structuredContent:r.structuredContent,diagnostic})
  }
  if(r.structuredContent!==undefined)return r.structuredContent
  const text=r.content[0].text
  try{return JSON.parse(text)}catch{return text}
 }
 catch(e){if(!['pdf_open','plctxt_usage'].includes(tool))failed=true;throw e}finally{active=false}
}
const shared={call,report,designPath,pid,generation,tools:session.tools}
const preflight=await early(shared);assert.equal(last,2)
const opt=await call('get_netlist_import_options');assert.equal(opt.status,'success');const args={netlist_path:input,source:'kNetlistV3',netlist_v3_type:'kNetlistV3Logic',import_mode:'kResetFootprintLocation',update_locked_footprint:false,remove_changed_tracks:true,define_custom_properties:false}
for(const k of Object.keys(args).slice(2))assert.equal(opt.data.defaults[k],args[k])
async function counts(){const result=[];for(const object_type of ['component','net'])result.push((await call('design_findbyname_query_v1',{object_type,name:'*',match_mode:'wildcard',offset:0,limit:1})).total);return result}
assert.deepEqual(await counts(),[0,0]);assert.equal(hash(file),expected);const lst=join(dir,'netrev.lst');assert.ok(!existsSync(lst))
const imported=await call('import_netlist',args);assert.equal(imported.status,'success');assert.equal(imported.data.log.updated,true);assert.equal(imported.data.log.design_file.replaceAll('/','\\'),designPath)
const text=readFileSync(lst,'utf8');assert.match(text,/Imported netlist successfully\./);assert.match(text,/Total\s+Errors:\s*0\s*$/m)
const totals=await counts();assert.deepEqual(totals,[202,82]);report(3,{counts:totals,status:'verified'})
await middle({...shared,count:totals[0]});assert.equal(last,10)
await finish({...shared,count:totals[0],preflight});assert.equal(last,17)
log({event:'end'});console.log('DONE',Date.now()-start)
}catch(e){
 log({event:'stop',last,seq,error:e.message,detail:e.structuredContent,diagnostic:e.diagnostic})
 console.error('STOP',last,seq,e.message)
 process.exitCode=1
}finally{
 session?.close()
 closeSync(fd)
 const summary=summarize(events)
 writeFileSync(join(dir,'summary.json'),JSON.stringify(summary,null,2),{flag:'wx'})
 if(summary.result==='incomplete')process.exitCode=1
}
