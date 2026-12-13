/** Main-window orchestration for a named Windows PCB document. Neither the child nor the model chooses the binding. */
import { lstat, stat } from 'node:fs/promises'
import { win32 as path } from 'node:path'
import { approveOnce, rededaMode } from './approval.js'
import { rededaDesignIdentity } from './identity.mjs'

const drive = /^[a-z]:[\\/]/iu
const reserved = /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/iu
const toolName = 'rededa_project'
function invalid() { throw new RangeError('Expected a local Windows .rpcb file path.') }
function segment(value) {
  if (!value || value.length > 255 || /[\u0000-\u001f<>:"|?*\\/]/u.test(value) || /[. ]$/u.test(value) || reserved.test(value)) invalid()
}

function pathParts(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 32767 || /^[\\/]/u.test(value)
    || (/^[a-z]:/iu.test(value) && !drive.test(value))) invalid()
  const rest = drive.test(value) ? value.slice(3) : value
  for (const part of rest.split(/[\\/]/u)) if (part && part !== '.' && part !== '..') segment(part)
}

/** Validate a host-supplied business brief; it travels to the child as plain text, never as a path. */
export function projectBrief(value) {
  if (value === undefined) return undefined
  if (typeof value !== 'string') invalid()
  const text = value.trim()
  if (text.length === 0 || text.length > 4000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(text)) invalid()
  return text
}

/** Resolve model input against the invoking Session's effective cwd. Never fall back to process.cwd(). */
export function resolveProjectPath(cwd, args) {
  if (typeof cwd !== 'string' || !drive.test(cwd)) invalid()
  pathParts(cwd)
  if (!args || typeof args !== 'object' || Array.isArray(args) || !['create','open'].includes(args.action)
    || Object.keys(args).some(key => !['action','name','directory','path'].includes(key))) invalid()
  if (Object.hasOwn(args,'path')) {
    if (Object.hasOwn(args,'name') || Object.hasOwn(args,'directory')) invalid()
    pathParts(args.path)
    if (!/\.rpcb$/iu.test(args.path) || !path.basename(args.path).slice(0,-5)) invalid()
    return path.resolve(cwd,args.path)
  }
  if (typeof args.name !== 'string') invalid()
  segment(args.name)
  const ext = path.extname(args.name)
  if (ext && ext.toLowerCase() !== '.rpcb') invalid()
  if (args.name.toLowerCase() === '.rpcb') invalid()
  const filename = ext ? args.name : `${args.name}.rpcb`
  segment(filename)
  if (Object.hasOwn(args,'directory')) pathParts(args.directory)
  return path.resolve(cwd,args.directory ?? '.',filename)
}

function isMain(ctx, agent) {
  return agent && typeof agent.id === 'string' && !agent.id.startsWith('rededa-') && ctx.agents.get(agent.id) === agent
    && agent.session?.id === agent.id && agent.session.header && agent.session.header.origin == null && !agent.session.header.parentSession
}
const result = (phase,reason,fields={}) => ({ status:'unavailable', phase, reason, ...fields })
const conflict = designPath => result('validate','already_exists',{designPath,nextStep:'Choose open for this file, or create with a different name.'})
const properties = {
  action:{type:'string',enum:['create','open'],description:'Create a new design without overwriting, or open an existing design.'},
  projects:{type:'array',minItems:1,maxItems:2,description:'Projects to create or open with their own background. Use with action; each project carries its own name, path or name plus directory, and optional background.',items:{type:'object',additionalProperties:false,properties:{name:{type:'string'},path:{type:'string'},directory:{type:'string'},background:{type:'string',description:'User-provided long-lived engineering context for this design.'}},required:[]}},

  path:{type:'string',description:'Complete .rpcb file path, absolute or relative to this session’s current directory. Use instead of name and directory.'},
  name:{type:'string',description:'File name, optionally ending in .rpcb. Use instead of path.'},
  names:{type:'array',items:{type:'string'},minItems:2,maxItems:2,description:'Two distinct file names for one explicit two-board request. Use with action and optional directory, instead of name or path.'},
  directory:{type:'string',description:'Existing local directory for name. An absolute path or a path relative to the session cwd; defaults to that cwd.'},
  task:{type:'string',description:'Optional business goal for the project conversation in the user’s words. Omit when the user has not stated one; never invent it.'},
  acceptance:{type:'string',description:'Optional acceptance criterion the user stated, such as a saved file or a checked design state. Omit when unstated.'},
}

/** Register only on a live top-level main session. Reject restricted calls before any filesystem or native operation. */
export function registerProjectTool(ctx, { launch, attach, reserve }) {
  const inFlight = new Set()
  const definition = {
    name: toolName,
    description:'Create or open a RedPCB design on the Windows desktop, then attach its project workspace and continuing conversation. Use only when the user asks to start or open a PCB project. For two named boards in one directory, pass both names in one call. Do not retry successful entries in a partial result. If the editor opened but attachment failed, retry with open, not create.',
    parameters:{type:'object',additionalProperties:false,properties,required:['action']},
    output:{schema:{type:'object'},render:(_args,value)=>[{type:'text',text:JSON.stringify(value)}]},
    presentCall:args=>({card:'generic',title:'Open RedPCB project',rawInput:args}),
    async execute(args,exec) {
      const {agent,signal}=exec
      const action=args?.action
      if (!isMain(ctx,agent)) return result('validate','not_controller')
      // A GUI process is not confined to the Session's workspace root, even for an open-only request.
      const mode = rededaMode(ctx, agent.session)
      const launchAllowed = () => mode !== undefined && rededaMode(ctx, agent.session) === mode && ctx.sandboxPolicy.resolve({session:agent.session}).mode === 'danger-full-access'
      if (!launchAllowed()) {
        return result('validate','permission_required',{nextStep:'Select the RedEDA restricted or autonomous permission preset in the controller conversation. Do not use another tool to launch the editor.'})
      }
      if (process.platform !== 'win32') return result('validate','unsupported_platform')
      const pair = args && Object.hasOwn(args,'names')
      let paths, briefs
      try {
        const cwd=ctx.workingDirectory.get(agent.session)
        const { task, acceptance, ...pathArgs } = args
        briefs={task:projectBrief(task),acceptance:projectBrief(acceptance)}
        if (pair) {
          if (!Array.isArray(args.names) || args.names.length !== 2 || Object.keys(args).some(k=>!['action','names','directory','task','acceptance'].includes(k))) invalid()
          paths=args.names.map(name=>resolveProjectPath(cwd,{action:args.action,name,...(Object.hasOwn(args,'directory')?{directory:args.directory}:{})}))
          if (paths[0].toLowerCase()===paths[1].toLowerCase()) invalid()
        } else paths=[resolveProjectPath(cwd,pathArgs)]
      } catch { return result('validate','invalid_path_or_arguments') }
      const run = async designPath => {
        const key=designPath.toLowerCase()
        if (inFlight.has(key)) return result('validate','project_busy',{designPath})
        inFlight.add(key)
        let phase='validate'
        let release
        try {
          signal.throwIfAborted()
          const parent=await stat(path.dirname(designPath)).catch(error=>{if(error.code!=='ENOENT')throw error})
          if (!parent?.isDirectory()) return result(phase,'directory_not_found',{designPath})
          const file=await lstat(designPath).catch(error=>{if(error.code!=='ENOENT')throw error})
          if (args.action==='create' && file) return conflict(designPath)
          if (args.action==='open' && !file) return result(phase,'not_found',{designPath})
          if (args.action==='open' && !file.isFile()) return result(phase,'not_a_regular_file',{designPath})
          signal.throwIfAborted()
          const identity=await rededaDesignIdentity(designPath)
          const reason=`${action==='create'?'新建':'打开'} RedPCB 工程并关联工程会话：${designPath}。仅限本次操作，不授权编辑或保存。`
          if (!await approveOnce(ctx,exec,toolName,reason)) return result('approval','not_approved',{designPath,
            nextStep:'The user rejected this launch or no approval answerer was available. Ask before retrying and do not launch the editor another way.'})
          if (!isMain(ctx,agent) || !launchAllowed()) return result('approval','permission_required',{designPath})
          try { release=await reserve(identity.id) } catch { return result('reserve','reservation_unavailable',{designPath}) }
          if (typeof release !== 'function') return result('reserve','reservation_unavailable',{designPath})
          phase='launch'
          signal.throwIfAborted()
          if (!isMain(ctx,agent) || !launchAllowed()) return result('approval','permission_required',{designPath})
          const opened=await launch({action,designPath,signal})
          if (opened.status!=='ready') {
            if (opened.reason==='already_exists') return conflict(designPath)
            return result(phase,opened.reason ?? 'editor_not_verified',{
              designPath,...(opened.createdPath?{createdPath:opened.createdPath}:{}),...(opened.recoveryPath?{recoveryPath:opened.recoveryPath}:{}),
              nextStep:opened.nextStep ?? (opened.reason==='unsupported_native_create_path'
                ? 'This RedPCB version can create only at an ASCII path. Ask for a different directory or design name; never silently rename it.'
                : 'Check the editor and target file before retrying. Use open if the file was created.'),
            })
          }
          if (typeof opened.designPath!=='string' || path.normalize(opened.designPath).toLowerCase()!==key) return result(phase,'wrong_document',{designPath})
          if (!(await lstat(designPath)).isFile()) return result(phase,'not_a_regular_file',{designPath})
          phase='attach'
          signal.throwIfAborted()
          const child=await attach({ctx,agent,designPath,signal,...briefs})
          if (child.status!=='ready' || child.sessionId!==identity.id || !child.workspaceId
            || !['child','legacy'].includes(child.mode) || (child.mode==='child' && child.parentSessionId!==agent.id)) return result(phase,child.reason ?? 'attachment_not_verified',{
            designPath,editorOpened:true,nextStep:child.nextStep ?? 'The editor opened. Inspect the existing conversation or retry with open.'})
          return {...child,status:'ready',designPath}
        } catch (error) {
          return result(phase,signal.aborted?'cancelled':phase==='validate'?'filesystem_error':'outcome_unknown',{
            designPath,...(phase==='attach'?{editorOpened:true}:{}),...(phase==='validate'?{}:{nextStep:'Inspect the editor and target file before retrying.'}),
          })
        } finally {
          try { if (typeof release === 'function') await release() } finally { inFlight.delete(key) }
        }
      }
      if (!pair) return run(paths[0])
      const projects=[]
      for (const designPath of paths) {
        try { projects.push(await run(designPath)) }
        catch { projects.push(result('release','outcome_unknown',{designPath,nextStep:'Inspect the target file and window reservation before retrying.'})) }
      }
      const successes=projects.filter(project=>project.status==='ready').length
      return {status:successes===2?'ready':successes===1?'partial':'unavailable',projects}
    },
  }
  ctx.effect(()=>ctx.tools.include({get:(name,scope)=>name===toolName && isMain(ctx,scope)?definition:undefined,
    getAll:scope=>isMain(ctx,scope)?[definition]:[]}), 'redpcb: main-session project launcher')
}
