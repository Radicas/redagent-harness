/** Windows RedPCB cold launch. Creation is one native launch at the target, guarded against a name taken meanwhile. */
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { lstat, readFile, realpath } from 'node:fs/promises'
import { basename, dirname, join, resolve, win32 } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { rededaDesignIdentity } from './identity.mjs'

const exec = promisify(execFile)
const observeScript = fileURLToPath(new URL('./launcher.ps1',import.meta.url))
const fail = reason => ({status:'unavailable',reason})
const key = p => win32.normalize(p).toLowerCase()
async function exists(path) {
  try { return await lstat(path) } catch (e) { if(e.code === 'ENOENT') return undefined; throw e }
}

/** Wait for the editor to finish writing a non-empty design file, bounded by the caller's abort signal. */
async function waitForFile(path,signal){
  const until=Date.now()+100000
  for(;;){
    signal?.throwIfAborted()
    const info=await exists(path)
    if(info&&info.isFile()&&info.size>0)return info
    if(info&&!info.isFile())return undefined
    if(info&&info.size===0&&Date.now()>until)return undefined
    if(Date.now()>until)return undefined
    await new Promise(done=>setTimeout(done,250))
  }
}

// Only the documented 3.0 profile is supported. Manifest changes require revalidation, not executing arbitrary product args.
async function installedRedPcb() {
  const startup = process.env.REDEDA_STARTUP
  if (!startup || !win32.isAbsolute(startup) || basename(startup).toUpperCase() !== 'HOME') throw Error('unsupported_installation')
  const root = join(dirname(startup),'RedECAD'), exe=join(root,'red_pcb.exe')
  const config = await readFile(join(startup,'boots','02_redpcb.toml'),'utf8')
  const sections=new Map();let section
  for(const raw of config.split(/\r?\n/u)) {
    const line=raw.trim();const heading=/^\[([a-z0-9._]+)\]$/iu.exec(line)
    if(heading){ section=new Map();sections.set(heading[1],section);continue }
    const prop=/^([a-z0-9_]+)\s*=\s*(.+)$/iu.exec(line); if(prop&&section)section.set(prop[1],prop[2])
  }
  const value=(s,k)=>JSON.parse(sections.get(s)?.get(k) ?? 'null')
  const args=['--input','{file_path}','--product','RED_PCB','--product_name','ecad','--product_sec','NORMAL']
  const env={ REDEDA_HOME:join(root,'ecad'), REDEDA_REDSCH_HOME:join(dirname(startup),'RedSCH'), USE_REDEDA_DAEMON_PROGRESS_PROCESS:'true' }
  if(value('product','name')!=='RED_PCB'||key(value('product','launcher'))!==key(exe)||key(value('product','work_dir'))!==key(root))throw Error('unsupported_installation')
  for(const [k,v] of Object.entries(env)) if(value('product.env',k)?.toLowerCase()!==v.toLowerCase())throw Error('unsupported_installation')
  for(const s of ['actions.new','actions.open']) {
    const raw=sections.get(s)?.get('args')??''
    if (JSON.stringify(JSON.parse(raw.replace(/,\s*\]$/u,']')))!==JSON.stringify(args))throw Error('unsupported_installation')
  }
  if(!(await lstat(exe)).isFile())throw Error('unsupported_installation')
  return {exe,root,env,args}
}
async function nativeAction(action,path,signal) {
  if(process.platform!=='win32')return fail('unsupported_platform')
  const observe=async(mode,pid=0)=>{
    const {stdout}=await exec('pwsh.exe',['-NoProfile','-NonInteractive','-File',observeScript,'-Action',mode,'-DesignPath',path,'-LaunchedPid',String(pid)],{signal,windowsHide:true,timeout:140000,maxBuffer:16384})
    return JSON.parse(stdout)
  }
  const existing=await observe('lookup')
  if(existing.status==='ready')return action==='open'?existing:fail('already_open')
  if(existing.reason!=='not_open')return existing
  let product
  try{product=await installedRedPcb()}catch{return fail('unsupported_installation')}
  // Inherit only Windows runtime and EDA launcher/licensing context, not agent credentials or endpoint secrets.
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(?:SystemRoot|windir|SystemDrive|ComSpec|PATH|PATHEXT|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA|ProgramData|ProgramFiles(?:\(x86\))?|CommonProgramFiles(?:\(x86\))?|HOMEDRIVE|HOMEPATH|USERNAME|COMPUTERNAME|PROCESSOR_ARCHITECTURE|NUMBER_OF_PROCESSORS|REDEDA_STARTUP|RED_LIC_SERVER|RED_CEF_SERVER|LM_LICENSE_FILE)$/iu.test(k)))
  signal?.throwIfAborted()
  const child=spawn(product.exe,product.args.map(v=>v==='{file_path}'?path:v),{cwd:product.root,env:{...env,...product.env},stdio:'ignore',detached:true,shell:false})
  await once(child,'spawn'); child.unref()
  return observe(action,child.pid)
}

/** Inject only the native editor boundary for offline testing of real file publication. */
export function createLauncher(runNative) {
  const active=new Set()
  // RedPCB initialization/normal shutdown can conflict across different boards on the same desktop.
  // Hold one slot across both native processes and exclusive publication, not just across individual spawns.
  let busy=false
  const waiters=[]
  const acquire=signal=>{
    signal?.throwIfAborted()
    if(!busy){busy=true;return true}
    if(waiters.length>=8)return false
    return new Promise((resolve,reject)=>{
      const wake=()=>{signal?.removeEventListener('abort',cancel);resolve(true)}
      const cancel=()=>{const i=waiters.indexOf(wake);if(i>=0)waiters.splice(i,1);reject(signal.reason)}
      waiters.push(wake);signal?.addEventListener('abort',cancel,{once:true})
    })
  }
  const release=()=>{const next=waiters.shift();if(next)next();else busy=false}
  return async ({action,designPath,signal})=>{
    if(!['open','create'].includes(action)||typeof designPath!=='string')return fail('invalid_request')
    try{await rededaDesignIdentity(designPath)}catch{return fail('invalid_path')}
    if(designPath.split(/[\\/]/u).slice(1).some(part=>/^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(part)))return fail('invalid_path')
    const path=resolve(designPath), parent=dirname(path), id=key(path)
    if(active.has(id))return fail('launch_in_progress')
    active.add(id)
    let acquired=false
    try{
      acquired=await acquire(signal)
      if(!acquired)return fail('launcher_busy')
      signal?.throwIfAborted()
      if(key(await realpath(parent))!==key(parent) || !(await lstat(parent)).isDirectory())return fail('invalid_directory')
      const existing=await exists(path)
      if(action==='create' && existing)return fail('already_exists')
      // On the verified 3.0 R3 build a Unicode target can show a window title yet never materialize a PCB.
      if(action==='create' && /[^\x20-\x7e]/u.test(path))return fail('unsupported_native_create_path')
      if(action==='open' && !existing)return fail('not_found')
      if(existing && (!existing.isFile()||existing.size===0))return fail('invalid_file')
      signal?.throwIfAborted()
      // RedPCB itself creates a blank board when the launch path does not exist, so creation needs one launch.
      const startedAt=Date.now()
      const result=await runNative('open',path,signal)
      if(result.status!=='ready'||key(result.designPath)!==key(path))return {...fail(result.reason??'launch_unconfirmed'),...(action==='create'?{createdPath:path}:{})}
      // The window title appears before the editor finishes writing a new board; an existing board is already written.
      const f=action==='create'?await waitForFile(path,signal):await exists(path)
      if(!f||!f.isFile()||!f.size)return {...fail('invalid_file'),...(action==='create'?{createdPath:path}:{})}
      if(action==='create'&&f.birthtimeMs>0&&f.birthtimeMs<startedAt){
        // The name was taken between the existence check and the launch; the editor opened the user's file.
        return fail('already_exists')
      }
      return {status:'ready',designPath:path}
    }catch{return {...fail(signal?.aborted?'aborted':'launch_failed'),...(action==='create'?{createdPath:path}:{})}}
    finally{
      active.delete(id)
      if(acquired)release()
    }
  }
}

/** Start or reuse a verified editor for an existing file, or create one at an unused target. */
export const launchRedPcb=createLauncher(nativeAction)
