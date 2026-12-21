/** Real native dispatch, durable JSON checkpoints, and a simulated editor. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { createBindings, waitForBinding } from '../binding.js'
import { registerMcpTools } from '../mcp-tools.js'
import { loadBusinessActions } from '../business-actions.js'
import { loadBusinessCapabilities } from '../business-capabilities.js'
import { registerBusinessPolicy } from '../business-policy.js'
import { registerCapabilities } from '../capabilities/index.js'
import { prepareMinLoop } from '../min-loop.js'
import { resolveMethods } from '../capabilities/runtime.js'
import { findComponent } from '../capabilities/find-component.js'
import { moveComponent } from '../capabilities/move-component.js'
import { rotateComponent } from '../capabilities/rotate-component.js'
import { checkComponentPlan, componentChecks, recoverComponentMove } from '../runner/component-plan.js'
import { runSequence } from '../runner/pilot.js'
import { mergeCopper } from '../capabilities/merge-copper.js'
import { copperEditor, mergeRequest } from './copper-editor.mjs'
import { registerPerformance } from '../performance/host.js'

const load = (name, path = 'core/tools') => import(pathToFileURL(createRequire(
  new URL(`../../../packages/${path}/package.json`, import.meta.url),
).resolve(`@deepseek-ai/${name}`)).href)
const { Context } = await load('cordis')
const { default: Projection } = await load('dsh-session-projection')
const { default: SystemPrompt } = await load('dsh-system-prompt')
const { default: Tools } = await load('dsh-tools')
const { ToolStep } = await load('dsh-tools/pipeline')
const native = await load('dsh-tool-registry-native')
const { DomainFacility } = await load('dsh-storage-domain', 'storage/storage-domain')
const { JsonStorageBackend } = await load('dsh-storage-json', 'storage/storage-json')
const { executeModelToolFixture } = await load('dsh-tool-testkit')
const actions = loadBusinessActions()
const capabilities = loadBusinessCapabilities()
const name = 'rededa_execute_capability'
const id = `rededa-${'b'.repeat(64)}`
const designPath = 'C:/Boards/relay-demo.rpcb'
const { list, check, apply, status } = mergeCopper.tools
const mcp = raw => `mcp__pcb__${raw}`
const lookup = 'design_findbyname_query_v1'
const find = refdes => ({ skill: 'find-component', input: { refdes } })
const move = (changes = {}) => ({ skill: 'move-component', input: { refdes: 'U1', dx: 5, dy: 0, unit: 'mm', ...changes } })
const translate = 'ecad_move_by_token_v1'
const readiness = { skill: 'start-environment', input: {} }
const preflight = { skill: 'export-fpt-coordinates', input: { operation: 'preflight' } }
const silk = { skill: 'silkscreen-check', input: { operation: 'preflight' } }
const silkInspect = 'inspect_silkscreen_check'
const silkDrc = 'run_silkscreen_check_drc'
const mismatch = { status: 'error', stage: 'usage', error: { code: 'PLCTXT_NATIVE_BINDING_MISMATCH' } }
const ping = 'bridge_ping_v1'
const inspect = 'ecad_design_inspect_v1'
const settings = 'design_setting_design_inspect_v1'
const overview = { skill: 'layout-overview', input: {} }

async function fixture(t, config = { timeoutMs: 3000, pollMs: 1 }, sharedRoot) {
  const root = sharedRoot ?? await mkdtemp(join(tmpdir(), 'rededa-capability-'))
  if (!sharedRoot) t.after(() => rm(root, { recursive: true, force: true }))
  const editor = copperEditor(designPath)
  const controller = { id: 'main', session: { id: 'main', header: {} } }
  const child = { id, session: { id, header: { origin: 'subagent', parentSession: controller.id } } }
  const f = { editor, child, controller, mode: 'autonomous', config, root, install: t.mock.fn(async () => ({ root })),
    actions, assignment: { action: 'open' } }
  const projectState = f.projectState = {
    mode: () => f.mode,
    project: () => ({ controllerSessionId: controller.id, designPath, instance: f.instance ?? { phase: 'ready' }, assignment: f.assignment }),
  }
  const verified = agent => agent === child
  const allowed = agent => verified(agent) && f.mode === 'autonomous'
  f.restart = async () => {
    await f.ctx?.fiber.dispose()
    const ctx = f.ctx = new Context()
    const backend = new JsonStorageBackend(root)
    ctx.provide('agents', new Map([[id, child], [controller.id, controller]]))
    ctx.provide('storage', { backend: { get: () => backend } })
    ctx.provide('storageDomain', new DomainFacility(ctx, { backend: 'json' }))
    ctx.effect(() => () => backend.close())
    await ctx.plugin(Projection)
    await ctx.plugin(SystemPrompt, {})
    await ctx.plugin(Tools)
    await ctx.plugin(native)
    const bindings = f.bindings = createBindings({
      adapters: { match: () => editor.adapter }, capabilities, directWrites: verified,
      autonomousAccess: () => allowed(child), reserveWrite: (...args) => f.runtime.reserveWrite(...args),
    })
    await ctx.plugin({ inject: ['tools', 'agents', 'storageDomain'], async apply(inner) {
      f.runtime = await registerCapabilities(inner, { actions: f.actions, capabilities, projectState, bindings, allowed, config: f.config, install: f.install,
        enableSimulation: f.enableSimulation, layoutRoot: join(root, 'layout'),
        checkPrepared: (exec, checkpoint) => f.guards.get(exec.callId)?.(checkpoint) })
      registerMcpTools(inner, { bindings, projectSessionId: agent => verified(agent) ? id : undefined })
      const simulation = f.simulation && installSimulation(inner, f)
      registerBusinessPolicy(inner, {
        isManagedChild: verified, isVerifiedChild: verified,
        isCapabilityDefinition: (agent, def) => f.runtime.isDefinition(agent, def)
          || (simulation && def === simulation && allowed(agent) && f.runtime.available(agent)),
        isBoundDefinition: (_, def) => bindings.ensure(id).definitions.includes(def), writesLocked: f.runtime.locked,
      })
      inner.tools.guard(exec => f.deny === exec.name ? 'denied' : undefined)
    } })
    assert.ok(await waitForBinding(bindings, id, AbortSignal.timeout(1000), 1000, 1))
  }
  f.guards = new Map()
  t.after(() => f.ctx.fiber.dispose())
  await f.restart()
  f.call = async (tool = name, args = mergeRequest, options = {}) => {
    const result = await executeModelToolFixture(f.ctx, {
      agent: child, toolStep: ToolStep.capture(f.ctx.tools, child), callId: 'test', name: tool, arguments: args,
      signal: new AbortController().signal, ...options,
    })
    assert.equal(result.isError, false, result.content[0]?.text)
    return result.value
  }
  return f
}

const outline = (changes = {}) => ({
  skill: 'draw-rectangle-outline', input: { x: 0, y: 0, width: 150, height: 100, unit: 'mm', layers: 'both', ...changes },
})
const configureRect = 'design_copper_rect_cc_configure_v1'
const createRect = 'design_copper_rect_cc_create_v1'
const alignment = 'get_auto_center_align_infos'

async function loopFixture(t) {
  const f = await fixture(t)
  f.actions = loadBusinessActions({ includeDevelopment: true })
  const netlist = join(f.root, 'netlist.txt')
  await writeFile(netlist, 'REDEDA_MAGIC')
  const prepared = await prepareMinLoop(netlist, f.actions.get('pcb-min-loop'), new AbortController().signal, f.root)
  assert.equal(prepared.status, 'prepared')
  f.assignment = prepared.assignment
  await f.restart()
  return f
}

test('performance sees internal native dispatch without altering board receipts', async t => {
  const f = await loopFixture(t)
  const reports = []
  const ctx = f.ctx
  // The native dispatch fixture has no Session log. Drive only this observer's lifecycle input.
  let sessionEvent
  const observer = registerPerformance({
    on: (key, fn, options) => key === 'session/event' ? (sessionEvent = fn) : ctx.on(key, fn, options),
    effect: (...args) => ctx.effect(...args),
  }, { output: { publish: r => reports.push(r), flush() {} } })
  sessionEvent(f.controller.session, { type: 'turn/start', data: {} })
  const dispatch = { agent: f.controller, token: Symbol(), name: 'rededa_project', arguments: { action: 'pcb-min-loop' } }
  await ctx.waterfall('tools/execute', dispatch, async () => observer.assign('main', id))
  ctx.emit('tools/result', dispatch, { isError: false, value: { status: 'assigned' } })
  const result = await f.call(name, outline())
  sessionEvent(f.child.session, { type: 'step/end', data: {} })
  const report = reports.at(-1)
  assert.equal(report.metrics.nestedToolCount, result.trace.length)
  assert.equal(report.metrics.allMcp.count, result.trace.length)
  assert.equal(report.steps[2].status, 'mocked')
  assert.equal(report.steps[2].toolCount, 1)
  assert.equal(f.editor.outlines.length, 2)
})

test('the test board gets both real rectangles and a separate mock gap, never another pair on replay', async t => {
  const f = await loopFixture(t)
  const result = await f.call(name, outline())
  assert.equal(result.status, 'mocked')
  assert.deepEqual(result.gaps.map(gap => gap.id), ['REDEDA-001'])
  assert.deepEqual(result.evidence.bbox, [[0, 0], [5905.5, 3937]])
  assert.deepEqual(result.evidence.layers, ['BOARD GEOMETRY/DESIGN_OUTLINE', 'BOARD GEOMETRY/OUTLINE'])
  assert.equal(result.evidence.layerObjectsVerified, false)
  assert.equal(result.evidence.placementBoundsVerified, true)
  assert.equal(result.evidence.saved, false)
  assert.deepEqual(f.editor.outlines.map(item => item.layer), result.evidence.layers)
  assert.equal(f.runtime.locked(id), false)
  await f.restart()
  assert.equal(f.runtime.status(id).phase, 'mocked')
  assert.equal((await f.call(name, outline())).reason, 'fresh_board_required')
  assert.equal(f.editor.outlines.length, 2)
  assert.equal((await f.call(name, move())).status, 'verified')
})

test('a product host, normal create or opened design cannot opt into a mock by changing tool arguments', async t => {
  const f = await loopFixture(t)
  const assignment = f.assignment
  for (const value of [{ ...assignment, action: 'open' }, { action: 'create', background: assignment.background }]) {
    f.assignment = value
    assert.equal((await f.call(name, outline())).reason, 'scenario_not_enabled')
  }
  assert.equal((await f.call(name, outline({ scenario: 'pcb-min-loop' }))).reason, 'invalid_input')
  f.assignment = assignment
  f.actions = actions
  await f.restart()
  assert.equal((await f.call(name, outline())).reason, 'scenario_not_enabled')
  assert.deepEqual(f.editor.calls, [])
})

test('invalid dimensions, existing placement bounds and misconfigured layers stop before creation', async t => {
  const f = await loopFixture(t)
  for (const changes of [{ width: 0 }, { height: -2 }, { layers: 'ETCH' }, { unit: 'px' }]) {
    assert.equal((await f.call(name, outline(changes))).reason, 'invalid_input')
  }
  assert.equal((await f.call(name, outline({ height: 0.0001 }))).reason, 'invalid_board_coordinates')
  f.editor.boardOutline = { x0: 0, y0: 0, x1: 1, y1: 1 }
  assert.equal((await f.call(name, outline())).reason, 'outline_exists')
  f.editor.boardOutline = null
  f.editor.intercept = (tool, data) => tool === configureRect ? { ...data, options: { ...data.options, corner: 'round' } } : data
  assert.equal((await f.call(name, outline())).reason, 'rectangle_configuration_mismatch')
  assert.equal(f.runtime.locked(id), false)
  assert.equal(f.editor.calls.includes(createRect), false)
})

test('a single requested design outline works at a negative origin without claiming placement evidence', async t => {
  const f = await loopFixture(t)
  const result = await f.call(name, outline({ x: -75, y: -50, layers: 'DESIGN_OUTLINE' }))
  assert.equal(result.status, 'mocked')
  assert.deepEqual(result.evidence.bbox, [[-2952.8, -1968.5], [2952.7, 1968.5]])
  assert.equal(result.evidence.placementBoundsVerified, false)
  assert.equal(f.editor.outlines.length, 1)
})

test('a bad first receipt stops before layer two and cannot be retried after restart', async t => {
  const f = await loopFixture(t)
  f.editor.intercept = (tool, data) => tool === createRect ? { ...data, created_count: 2 } : data
  assert.equal((await f.call(name, outline())).reason, 'invalid_write_receipt')
  await f.restart()
  assert.equal((await f.call(name, outline())).reason, 'missing_receipt_or_checkpoint')
  assert.equal(f.editor.outlines.length, 1)
  assert.equal(f.runtime.locked(id), true)
})

test('a lost second receipt retains the first layer and locks all further edits', async t => {
  const f = await loopFixture(t)
  f.editor.intercept = (tool, data) => tool === createRect && data.created_count === 2 ? { ...data, last_result: null } : data
  assert.equal((await f.call(name, outline())).status, 'unknown')
  await f.restart()
  const result = await f.call(name, outline())
  assert.deepEqual(result.confirmedLayers, ['DESIGN_OUTLINE'])
  assert.equal(result.status, 'unknown')
  assert.equal((await f.call(mcp(configureRect), { options: {} })).reason, 'pending_capability')
  assert.equal(f.editor.outlines.length, 2)
})

test('the mock never hides wrong placement bounds and recovery reads without reconfiguring or drawing', async t => {
  const f = await loopFixture(t)
  f.editor.intercept = (tool, data) => {
    if (tool === alignment && f.editor.boardOutline) data.data.result.boardOutline = { ...f.editor.boardOutline, x1: 1 }
    return data
  }
  assert.equal((await f.call(name, outline())).status, 'unverified')
  assert.equal(f.runtime.locked(id), true)
  f.editor.intercept = undefined
  await f.restart()
  f.editor.calls.length = 0
  assert.equal((await f.call(name, outline())).status, 'mocked')
  assert.deepEqual(f.editor.calls, ['design_copper_rect_cc_status_v1', alignment])
})

test('readiness verifies only the assigned design and preserves the last write checkpoint', async t => {
  const f = await fixture(t)
  assert.equal((await f.call(name, { ...readiness, input: { path: 'C:/other.rpcb' } })).reason, 'invalid_input')
  assert.deepEqual(f.editor.calls, [])
  await f.call(name, move())
  const latest = f.ctx.storageDomain.get('rededa_capability_runs').table('latest')
  const previous = structuredClone(latest.get(id))
  f.editor.accuracy = 0
  assert.deepEqual(await f.call(name, readiness), {
    skill: 'start-environment', status: 'verified', designPath, designName: 'relay-demo',
    pong: true, units: 'mils', accuracy: 0, trace: [ping, inspect, settings].map(tool => ({ tool, outcome: 'ok' })),
  })
  assert.deepEqual(latest.get(id), previous)
})

test('failed readiness stops at the first invalid read, without editing or guessing board units', async t => {
  const f = await fixture(t)
  for (const [tool, response, reason] of [
    [ping, { pong: false }, 'invalid_ping_response'],
    [inspect, { design: { open: false, name: 'relay-demo' } }, 'open_design_mismatch'],
    [inspect, { design: { open: true, name: 'other.rpcb' } }, 'open_design_mismatch'],
    [settings, { unit: 'pixels', accuracy: 1 }, 'invalid_board_settings'],
    [settings, { unit: 'mils' }, 'invalid_board_settings'],
    [settings, { unit: 'mils', accuracy: 5 }, 'invalid_board_settings'],
  ]) {
    f.editor.calls.length = 0
    f.editor.intercept = (name, data) => name === tool ? response : data
    const result = await f.call(name, readiness)
    assert.equal(result.status, 'failed')
    assert.equal(result.reason, reason)
    assert.deepEqual(f.editor.calls, [ping, inspect, settings].slice(0, [ping, inspect, settings].indexOf(tool) + 1))
  }
  assert.equal(f.runtime.status(id), undefined)
})

test('the disposable loop selects installed CLIs without an editor export channel', async t => {
  const f = await loopFixture(t)
  const bin = join(f.root, 'ecad', 'bin')
  await mkdir(bin, { recursive: true })
  for (const file of ['plctxt.exe', 'pdf_out.exe']) await writeFile(join(bin, file), 'fixture only')
  f.editor.tools.splice(f.editor.tools.findIndex(tool => tool.rawName === 'plctxt_usage'), 1)
  await f.restart()
  const result = await f.call(name, preflight)
  assert.equal(result.route, 'cli_after_save')
  assert.equal(result.executable, join(bin, 'plctxt.exe'))
  assert.equal(result.pdfExecutable, join(bin, 'pdf_out.exe'))
  assert.equal(result.exported, false)
  assert.deepEqual(f.editor.calls, [])
})

function overviewPages(f, { components = 101, nets = 1, mutate = () => {} } = {}) {
  const queries = []
  const reply = f.editor.reply.bind(f.editor)
  f.editor.boardOutline = { x0: -10, y0: 0, x1: 59055, y1: 39370 }
  f.editor.reply = (tool, args) => {
    if (tool !== lookup) return reply(tool, args)
    queries.push(args)
    const { object_type: type, offset, limit } = args
    const total = type === 'component' ? components : nets
    const objects = Array.from({ length: Math.min(limit, total - offset) }, (_, index) => {
      const n = index + offset
      const locatable = type === 'net' || n !== 1
      const placed = type === 'component' && locatable
      return {
        name: `${type}${n}`, token: `private-${type}${n}`, type, units: 'mils', match_count: 1,
        locatable, locatable_count: Number(locatable), bbox: null, position: placed ? [n === 100 ? 5905.6 : -1, 3937] : null,
        side: placed ? n === 100 ? 'bottom' : 'top' : null, rotation: placed ? 0 : null, footprint: placed ? '0603' : null,
      }
    })
    const page = { total, offset, objects, has_more: offset + objects.length < total }
    mutate(page, type)
    return page
  }
  return queries
}

test('product layout capability plans from the bound snapshot, emits a preview and never edits the design', async t => {
  const f = await fixture(t)
  f.editor.tools.push({ rawName:'ecad_objects_children_v1', inputSchema:{type:'object',properties:{token:{type:'string'}}} },
    { rawName:'design_board_loops_inspect_v1', inputSchema:{type:'object',properties:{}} })
  await f.restart()
  const original=f.editor.reply.bind(f.editor), token='sel-component-00000001', bbox=[[1170,80],[1230,120]]
  const page=objects=>({units:'mils',accuracy:1,total:objects.length,objects,next_cursor:null,unsupported_types:[]})
  let locked=false
  f.editor.reply=(tool,args)=>{
    if(tool==='design_board_loops_inspect_v1')return {units:'mils',accuracy:1,loops:[[[0,0,900,0,0,0,0],[900,0,900,700,0,0,0],[900,700,0,700,0,0,0],[0,700,0,0,0,0,0]]]}
    if(tool===lookup){
      const part=args.object_type==='component'
      return {total:1,offset:0,has_more:false,objects:[{type:args.object_type,name:part?'R77':'NET',token:part?token:'sel-net-00000002',units:'mils',match_count:1,locatable_count:1,locatable:true,
        bbox,position:part?[1200,100]:null,rotation:part?0:null,side:part?'top':null,footprint:part?'R0603':null}]}
    }
    if(tool==='ecad_objects_list_v1'){
      const type=args.filter.types[0]
      if(type==='component')return page([{type,token,bbox,locked,editable:!locked}])
      if(type==='shape')return page([{type,token:'shape',bbox,subclass:'PACKAGE GEOMETRY/PLACE_BOUND_TOP',net:null,locked:false}])
      return page([1,2].map(i=>({type:'pin',token:'pin'+i,net:'NET',pinRefdes:'R77',bbox,locked:true})))
    }
    return original(tool,args)
  }
  const snap=await f.call(name,{skill:'project-snapshot',input:{operation:'capture'}})
  assert.equal(snap.status,'verified',JSON.stringify(snap))
  const input={snapshotId:snap.snapshotId,mode:'full',allowPcbOnly:true}
  const run=changes=>f.call(name,{skill:'plan-component-layout',input:{...input,...changes}})
  const result=await run({})
  assert.equal(result.status,'verified',JSON.stringify(result))
  assert.equal(result.executable,false);assert.equal(result.changedCount,1)
  assert.ok(result.preview.startsWith(f.root));assert.match(readFileSync(result.preview,'utf8'),/R77/)
  const plan=JSON.parse(readFileSync(result.report,'utf8'))
  assert.equal(plan.planId,result.planId);assert.equal(plan.placements.length,1)
  assert.doesNotMatch(JSON.stringify(plan),/sel-component|pin1/)
  assert.equal((await run({output:'C:/bad'})).reason,'invalid_input')
  assert.equal((await run({allowPcbOnly:false})).reason,'schematic_required')
  locked=true
  assert.equal((await run({})).reason,'fixed_outside')
  assert.ok(!f.editor.calls.some(t=>[translate,'ecad_rotate_by_token_v1','ecad_file_save_v1'].includes(t)))
  await f.call(name,{skill:'project-snapshot',input:{operation:'capture'}})
  assert.equal((await run({})).reason,'snapshot_unavailable')
})

test('a snapshot uses only planned reads, serves indexed answers, then expires on editor writes', async t => {
  const f = await fixture(t)
  f.editor.tools.push({ rawName: 'ecad_objects_children_v1', inputSchema: { type: 'object',
    properties: { token: { type: 'string' } }, required: ['token'] } })
  await f.restart()
  const reply = f.editor.reply.bind(f.editor)
  const pin = { type: 'pin', token: 'sel-pin-00000001', net: 'VDD', bbox: [[0, 0], [1, 1]], locked: true, subclass: null }
  const page = objects => ({ units: 'mils', accuracy: 1, total: objects.length, objects, next_cursor: null, unsupported_types: [] })
  f.editor.reply = (tool, args) => {
    if (tool === 'ecad_file_save_v1') return { saved: true, design: 'fixture' }
    if (tool === lookup) {
      const component = args.object_type === 'component'
      return { total: 1, offset: 0, has_more: false, objects: [{ type: args.object_type, name: component ? 'U1' : 'VDD',
        token: component ? 'sel-component-00000002' : 'sel-net-00000003', position: component ? [0, 0] : null,
        units: 'mils', rotation: component ? 0 : null, side: component ? 'top' : null, footprint: component ? 'SOP' : null,
        bbox: [[0, 0], [1, 1]], match_count: 1, locatable_count: 1, locatable: true }] }
    }
    if (tool === 'ecad_objects_list_v1') return page(args.filter.types[0] === 'pin' ? [pin] : [])
    if (tool === 'ecad_objects_children_v1') {
      assert.equal(args.token, 'sel-component-00000002')
      return page([pin])
    }
    return reply(tool, args)
  }
  const run = input => f.call(name, { skill: 'project-snapshot', input })
  assert.equal((await run({ operation: 'capture', token: 'other' })).reason, 'invalid_input')
  const snapshot = await run({ operation: 'capture' })
  assert.equal(snapshot.status, 'verified', JSON.stringify(snapshot))
  const q = { operation: 'component', refdes: 'U1', snapshotId: snapshot.snapshotId }
  const count = f.editor.calls.length
  const result = await run(q)
  assert.equal(result.items[0].net, 'VDD')
  assert.doesNotMatch(JSON.stringify(result), /sel-pin|sel-component/u)
  const branches = { ...q, operation: 'branches' }
  assert.equal((await run(branches)).distinctPeers, 0)
  const repeats = { operation: 'repeats', maxMembers: 5, snapshotId: snapshot.snapshotId }
  assert.equal((await run(repeats)).families, 0)
  const roles = { operation: 'netRoles', name: 'VDD', snapshotId: snapshot.snapshotId }
  assert.equal((await run(roles)).items[0].role, 'power')
  const anchors = { operation: 'anchors', snapshotId: snapshot.snapshotId }
  assert.equal((await run(anchors)).total, 0)
  assert.equal((await run({ ...q, operation: 'module' })).status, 'not_anchor')
  assert.equal((await run({ ...q, operation: 'brief' })).status, 'not_anchor')
  const evidence = { ...q, operation: 'checkEvidence', claims: [{ peer: 'R1', net: 'VDD' }] }
  assert.equal((await run(evidence)).status, 'not_anchor')
  const report = { operation: 'reportEvidence', snapshotId: snapshot.snapshotId, reportClaims: [{ refdes: 'U1', peer: 'R1', net: 'VDD' }] }
  assert.equal((await run(report)).items[0].reason, 'not_anchor')
  assert.equal((await run({ ...evidence, claims: [] })).reason, 'invalid_input')
  assert.equal((await run({ ...anchors, refdes: 'U1' })).reason, 'invalid_input')
  assert.equal((await run({ ...q, operation: 'componentRoles' })).items[0].assessment, 'unresolved')
  assert.equal((await run({ ...roles, refdes: 'U1' })).reason, 'invalid_input')
  assert.equal((await run({ ...repeats, refdes: 'U1' })).reason, 'invalid_input')
  assert.equal((await run({ ...q, operation: 'trace', target: 'J2' })).status, 'not_found')
  assert.equal(f.editor.calls.length, count)
  await f.call(mcp('ecad_file_save_v1'), {})
  assert.equal((await run(q)).reason, 'snapshot_unavailable')
  assert.equal((await run(branches)).reason, 'snapshot_unavailable')
  assert.equal((await run(repeats)).reason, 'snapshot_unavailable')
  assert.equal((await run(roles)).reason, 'snapshot_unavailable')
  assert.equal((await run(anchors)).reason, 'snapshot_unavailable')
  assert.equal((await run(evidence)).reason, 'snapshot_unavailable')
  assert.equal((await run(report)).reason, 'snapshot_unavailable')
})

test('layout overview pages both inventories and screens only origins against the scaled placement bounds', async t => {
  const f = await fixture(t)
  const queries = overviewPages(f, { nets: 200 })
  assert.equal((await f.call(name, { ...overview, input: { offset: 1 } })).reason, 'invalid_input')
  const result = await f.call(name, overview)
  assert.equal(result.status, 'verified')
  assert.equal(result.designPath, designPath)
  assert.equal(result.units, 'mils')
  assert.equal(result.accuracy, 1)
  assert.deepEqual(result.placementBounds, [[-1, 0], [5905.5, 3937]])
  assert.deepEqual(result.components, { total: 101, locatable: 100, notLocatable: 1, top: 99, bottom: 1 })
  assert.deepEqual(result.nets, { total: 200 })
  assert.deepEqual(result.originScreen, { insideOrOnBoundary: 99, outside: 1, unchecked: 1 })
  assert.equal(result.snapshotAtomic, false)
  assert.equal(result.scope, 'placement_aabb_origins_only')
  assert.doesNotMatch(JSON.stringify(result), /private-|component100|net100/u)
  assert.deepEqual(queries, ['component', 'net'].flatMap(object_type => [0, 100].map(offset => ({
    object_type, name: '*', match_mode: 'wildcard', offset, limit: 100,
  }))))
  assert.deepEqual(f.editor.calls, [inspect, settings, alignment, lookup, lookup, lookup, lookup, settings, inspect])
  assert.equal(f.runtime.status(id), undefined)
})

test('layout overview distinguishes absent placement bounds and empty inventory from malformed geometry', async t => {
  const f = await fixture(t)
  overviewPages(f, { components: 1, nets: 0 })
  f.editor.boardOutline = null
  const result = await f.call(name, overview)
  assert.equal(result.status, 'verified')
  assert.equal(result.placementBounds, null)
  assert.deepEqual(result.originScreen, { insideOrOnBoundary: null, outside: null, unchecked: 1 })
  assert.equal(result.nets.total, 0)
  for (const x1 of [0, -1, 1.1, 2 ** 53]) {
    f.editor.boardOutline = { x0: 0, y0: 0, x1, y1: 1 }
    assert.equal((await f.call(name, overview)).reason, 'invalid_outline_readback')
  }
})

test('layout overview rejects conflicting pages, duplicates and invalid positions without returning partial counts', async t => {
  const f = await fixture(t)
  let change
  overviewPages(f, { mutate: (page, type) => change(page, type) })
  for (change of [
    page => { page.objects.pop() }, page => { page.has_more = false }, page => { page.offset++ },
    page => { if (page.offset) page.total++ }, page => { page.total = 100001 },
    page => { if (page.offset) page.objects[0].name = 'component0' },
    page => { if (page.offset) page.objects[0].token = 'private-component0' },
    page => { delete page.objects[0].token },
    page => { page.objects[0].match_count = 2 }, page => { page.objects[0].locatable_count = 0 },
    page => { page.objects[0].units = 'millimeters' }, page => { page.objects[0].position = null },
    page => { page.objects[1].position = [0, 0] }, page => { page.objects[0].position = [0, 0.01] },
    (page, type) => { if (type === 'net') page.objects[0].type = 'component' },
  ]) {
    const result = await f.call(name, overview)
    assert.equal(result.status, 'failed')
    assert.equal(result.components, undefined)
  }
})

test('layout overview checks the live schema on later offsets and rechecks identity and units', async t => {
  const f = await fixture(t)
  const queries = overviewPages(f)
  const offset = f.ctx.tools.get(mcp(lookup), f.child).parameters.properties.offset
  offset.maximum = 99
  assert.equal((await f.call(name, overview)).reason, 'incompatible_schema')
  assert.equal(queries.length, 1)
  delete offset.maximum
  for (const tool of [inspect, settings]) {
    let count = 0
    f.editor.intercept = (key, reply) => key === tool && ++count === 2
      ? tool === inspect ? { design: { name: 'different', open: true } } : { unit: 'mils', accuracy: 2 } : reply
    const result = await f.call(name, overview)
    assert.equal(result.status, 'failed')
    assert.equal(result.components, undefined)
  }
})

test('placement preflight reads usage once and requires every editor export tool without dispatching them', async t => {
  const f = await fixture(t)
  assert.deepEqual(await f.call(name, preflight), {
    skill: preflight.skill, status: 'verified', route: 'editor', exported: false,
    trace: [{ tool: 'plctxt_usage', outcome: 'ok' }],
  })
  f.editor.tools.splice(f.editor.tools.findIndex(tool => tool.rawName === 'plctxt_export'), 1)
  await f.restart()
  const result = await f.call(name, preflight)
  assert.equal(result.status, 'unavailable')
  assert.deepEqual(result.missing, ['plctxt_export'])
  assert.equal(f.install.mock.callCount(), 0)
  assert.deepEqual(f.editor.calls, ['plctxt_usage', 'plctxt_usage'])
  assert.equal(f.runtime.status(id), undefined)
})

test('only a native placement mismatch checks the local exporter and defers export until a confirmed save', async t => {
  const f = await fixture(t)
  f.editor.intercept = () => mismatch
  const bin = join(f.root, 'ecad', 'bin')
  const executable = join(bin, 'plctxt.exe')
  assert.equal((await f.call(name, preflight)).reason, 'exporter_missing')
  await mkdir(bin, { recursive: true })
  await writeFile(executable, '')
  assert.equal((await f.call(name, preflight)).reason, 'exporter_missing')
  await writeFile(executable, 'test only')
  assert.deepEqual(await f.call(name, preflight), {
    skill: preflight.skill, status: 'verified', route: 'cli_after_save', executable,
    editorError: mismatch.error.code, exported: false, trace: [{ tool: 'plctxt_usage', outcome: 'error' }],
  })
  f.install.mock.mockImplementation(async () => { throw new Error('unsupported_installation') })
  assert.equal((await f.call(name, preflight)).reason, 'exporter_check_failed')
  assert.deepEqual(f.editor.calls, Array(4).fill('plctxt_usage'))
})

test('a denial, invalid usage, unrelated editor error or disconnect never selects a local exporter', async t => {
  const f = await fixture(t)
  for (const input of [{}, { operation: 'export' }, { ...preflight.input, path: 'C:/other.exe' }]) {
    assert.equal((await f.call(name, { ...preflight, input })).reason, 'invalid_input')
  }
  f.deny = mcp('plctxt_usage')
  assert.equal((await f.call(name, preflight)).reason, 'tool_denied_or_failed')
  assert.ok((await f.call(name, preflight)).detail)
  assert.deepEqual(f.editor.calls, [])
  f.deny = undefined
  for (const response of [
    { status: 'success', data: { operation: 'plctxt_usage', usage: ' ' } },
    { ...mismatch, error: { code: 'OTHER', message: mismatch.error.code } },
    { ...mismatch, stage: 'export' },
  ]) {
    f.editor.intercept = () => response
    assert.equal((await f.call(name, preflight)).status, 'failed')
  }
  f.editor.intercept = () => { throw new Error('disconnected') }
  assert.equal((await f.call(name, preflight)).reason, 'disconnected')
  assert.equal(f.install.mock.callCount(), 0)
})

test('silkscreen preflight preserves missing-layer warnings without treating an empty board as zero violations', async t => {
  const f = await fixture(t)
  const result = await f.call(name, silk)
  assert.deepEqual(result, {
    skill: silk.skill, status: 'verified', drcExecuted: false, units: 'mils', accuracy: 1, side: 'both',
    sourceSegments: 0, sourceTextBlocks: 0, obstacleObjects: 0,
    warnings: ['Missing layer: MANUFACTURING/NO_SILKSCREEN_TOP'], trace: [{ tool: silkInspect, outcome: 'ok' }],
  })
  f.editor.intercept = (_, reply) => ({
    ...reply, warnings: [], data: { ...reply.data, source_segments: 22, source_text_blocks: [1, 4], obstacle_objects: 5 },
  })
  const populated = await f.call(name, silk)
  assert.equal(populated.sourceSegments, 22)
  assert.equal(populated.sourceTextBlocks, 2)
  assert.equal(populated.obstacleObjects, 5)
  assert.deepEqual(f.editor.calls, [silkInspect, silkInspect])
  assert.equal(f.runtime.status(id), undefined)
})

test('silkscreen preflight checks the live DRC schema but cannot run a check or accept a custom config', async t => {
  const f = await fixture(t)
  for (const input of [{}, { operation: 'drc' }, { operation: 'preflight', config: {} }]) {
    assert.equal((await f.call(name, { ...silk, input })).reason, 'invalid_input')
  }
  f.deny = mcp(silkInspect)
  assert.equal((await f.call(name, silk)).reason, 'tool_denied_or_failed')
  f.deny = undefined
  f.ctx.tools.get(mcp(silkDrc), f.child).parameters.properties.mode.enum = ['text_source']
  assert.equal((await f.call(name, silk)).reason, 'incompatible_drc_schema')
  f.editor.tools.splice(f.editor.tools.findIndex(tool => tool.rawName === silkDrc), 1)
  await f.restart()
  assert.equal((await f.call(name, silk)).reason, 'drc_tool_missing')
  assert.deepEqual(f.editor.calls, [silkInspect])
})

test('silkscreen preflight distinguishes a missing module from unconfirmed or inconsistent results', async t => {
  const f = await fixture(t)
  const ok = f.editor.reply(silkInspect)
  const missing = { status: 'error', state: 'unchanged', saved: false, error: { code: 'CAPABILITY_NOT_FOUND' } }
  const bridge = { ...missing, error: { code: 'BRIDGE_RESULT_UNCONFIRMED' }, bridge_error: missing.error }
  for (const response of [missing, bridge]) {
    f.editor.intercept = () => response
    assert.equal((await f.call(name, silk)).reason, 'silkscreen_module_missing')
  }
  const config = changes => ({ ...ok, data: { ...ok.data, config: { ...ok.data.config, ...changes } } })
  for (const response of [
    { ...missing, state: 'unknown' }, { ...bridge, bridge_error: { code: 'TIMEOUT' } },
    { ...ok, saved: true }, { ...ok, state: 'unknown' }, { ...ok, warnings: undefined },
    { ...ok, data: { ...ok.data, source_segments: -1 } }, config({ units: 'millimeters' }),
    config({ source_layers: ['REF DES/SILKSCREEN_TOP'] }), config({ text: false, lines: false, shapes: false }),
  ]) {
    f.editor.intercept = () => response
    const result = await f.call(name, silk)
    assert.equal(result.status, 'failed')
    assert.equal(result.sourceSegments, undefined)
  }
  assert.deepEqual([...new Set(f.editor.calls)], [silkInspect])
})

test('exact lookup publishes placement facts with one native read and no editor handle or write checkpoint', async t => {
  const f = await fixture(t)
  const reply = t.mock.method(f.editor, 'reply')
  const result = await f.call(name, find('U1'))
  assert.deepEqual(result, {
    skill: 'find-component', status: 'verified', refdes: 'U1', position: [4945.6, 4447.5], units: 'mils',
    rotation: 0, side: 'top', footprint: 'VRB_D-6W', locatable: true, trace: [{ tool: lookup, outcome: 'ok' }],
  })
  assert.deepEqual(f.editor.calls, [lookup])
  assert.deepEqual(reply.mock.calls[0].arguments[1], {
    object_type: 'component', name: 'U1', match_mode: 'exact', offset: 0, limit: 2,
  })
  assert.equal(f.ctx.storageDomain.get('rededa_capability_runs').table('latest').get(id), undefined)
  assert.equal(f.runtime.locked(id), false)
})

test('missing, duplicate and unplaced components are distinct from an invalid response or a failed query', async t => {
  const f = await fixture(t)
  assert.equal((await f.call(name, find('U2'))).status, 'not_found')
  const page = f.editor.reply(lookup, { name: 'U1' })
  const [item] = page.objects
  for (const [expected, response] of [
    ['ambiguous', { ...page, total: 3, has_more: true, objects: [item, { ...item, token: 'other' }] }],
    ['ambiguous', { ...page, objects: [{ ...item, match_count: 2 }] }],
    ['not_locatable', { ...page, objects: [{ ...item, locatable: false, locatable_count: 0, position: null }] }],
    ['failed', { ...page, objects: [] }],
    ['failed', { ...page, objects: [{ ...item, name: 'U11' }] }],
    ['failed', { ...page, objects: [{ ...item, position: null }] }],
    ['failed', undefined],
  ]) {
    f.editor.intercept = () => response
    const result = await f.call(name, find('U1'))
    assert.equal(result.status, expected)
    assert.equal(result.position, undefined)
    assert.equal(result.trace.length, 1)
  }
  f.editor.intercept = () => { throw new Error('disconnected') }
  const failure = await f.call(name, find('U1'))
  assert.equal(failure.status, 'failed')
  assert.equal(failure.reason, 'disconnected')
  assert.equal(f.runtime.locked(id), false)
})

test('lookup rejects wildcards, extra arguments and a denied or non-query tool before reaching the editor', async t => {
  const f = await fixture(t)
  for (const input of [{ refdes: ' ' }, { refdes: 'U*' }, { refdes: 'U1', match_mode: 'wildcard' }]) {
    assert.equal((await f.call(name, { skill: 'find-component', input })).reason, 'invalid_input')
  }
  f.deny = mcp(lookup)
  assert.equal((await f.call(name, find('U1'))).reason, 'tool_denied_or_failed')
  f.deny = undefined
  f.ctx.tools.get(mcp(lookup), f.child).query = false
  assert.equal((await f.call(name, find('U1'))).reason, 'required_tool_unavailable')
  assert.deepEqual(f.editor.calls, [])
})

test('relative move reads a fresh editable component and verifies the signed board-unit displacement', async t => {
  const f = await fixture(t)
  const reply = t.mock.method(f.editor, 'reply')
  const result = await f.call(name, move({ dy: -2.54 }))
  assert.equal(result.status, 'verified')
  assert.deepEqual(f.editor.calls, [lookup, list, translate, lookup])
  assert.deepEqual(reply.mock.calls[1].arguments[1].filter.where, [{ field: 'refdes', op: 'eq', value: 'U1' }])
  assert.deepEqual(reply.mock.calls[2].arguments[1], { tokens: ['component-3'], x_delta: 196.9, y_delta: -100 })
  assert.deepEqual(result.evidence, {
    before: [4945.6, 4447.5], delta: [196.9, -100], after: [5142.5, 4347.5], units: 'mils',
    rotation: 0, side: 'top', footprint: 'VRB_D-6W', saved: false,
  })
  assert.doesNotMatch(JSON.stringify(result), /component-3/u)
  assert.equal((await f.call(name, move({ dx: -5 }))).status, 'verified')
  assert.deepEqual(f.editor.position, [4945.6, 4347.5])
})

test('unsafe targets, malformed input and offsets smaller than the board precision never dispatch a move', async t => {
  const f = await fixture(t)
  for (const change of [{ unit: 'px' }, { refdes: 'U*' }, { tokens: ['other'] }, { dx: '5' }]) {
    assert.equal((await f.call(name, move(change))).reason, 'invalid_input')
  }
  assert.equal((await f.call(name, move({ dx: 0 }))).reason, 'zero_displacement')
  assert.deepEqual(f.editor.calls, [])
  assert.equal((await f.call(name, move({ refdes: 'U2' }))).reason, 'not_found')
  assert.equal((await f.call(name, move({ dx: 0.0001 }))).reason, 'below_board_precision')
  for (const change of [{ locked: true }, { editable: false }, { type: 'pin' }, { token: 'other' }]) {
    f.editor.intercept = (tool, data) => tool === list ? { ...data, objects: [{ ...data.objects[0], ...change }] } : data
    assert.equal((await f.call(name, move())).status, 'blocked')
  }
  f.editor.intercept = undefined
  f.ctx.tools.get(mcp(translate), f.child).parameters.properties.x_delta.maximum = 100
  assert.equal((await f.call(name, move())).reason, 'incompatible_schema')
  assert.equal(f.editor.calls.includes(translate), false)
  assert.equal(f.runtime.locked(id), false)
})

test('a successful move receipt cannot substitute for the expected coordinates', async t => {
  const f = await fixture(t)
  const initial = f.editor.reply(lookup, { name: 'U1' })
  f.editor.intercept = (tool, data) => tool === lookup ? initial : data
  const result = await f.call(name, move())
  assert.equal(result.status, 'unverified')
  assert.equal(result.reason, 'move_readback_mismatch')
  assert.equal(f.runtime.locked(id), true)
  assert.deepEqual(f.editor.calls, [lookup, list, translate, lookup])
})

test('a routed child shares the design lock and checkpoint across restart without replaying its write', async t => {
  const f = await fixture(t)
  const design = `rededa-${'a'.repeat(64)}`
  const sibling = `rededa-${'c'.repeat(64)}`
  f.projectState.designIdOf = child => child === id || child === sibling ? design : undefined
  const initial = f.editor.reply(lookup, { name: 'U1' })
  let running
  f.editor.intercept = (tool, data) => {
    if (tool === translate) running = f.runtime.status(design)
    return tool === lookup ? initial : data
  }
  assert.equal((await f.call(name, move())).status, 'unverified')
  assert.deepEqual(running, { phase: 'running' })
  assert.equal(f.runtime.locked(design), true)
  await f.restart()
  assert.equal(f.runtime.status(sibling).phase, 'unverified')
  assert.equal(await f.runtime.reserveWrite({ agent: { id: sibling } }, {}), undefined)
  f.editor.intercept = undefined
  assert.equal((await f.call(name, move())).status, 'verified')
  assert.equal(f.runtime.locked(design), false)
  assert.equal(f.runtime.status(design).phase, 'verified')
  assert.deepEqual(f.editor.calls, [lookup, list, translate, lookup, lookup])
})

test('a changed angle blocks editing even with the right coordinates; restart verifies without moving again', async t => {
  const f = await fixture(t)
  f.editor.intercept = (tool, data) => tool === lookup && f.editor.calls.includes(translate)
    ? { ...data, objects: [{ ...data.objects[0], rotation: 90 }] } : data
  assert.equal((await f.call(name, move())).status, 'unverified')
  assert.equal(f.runtime.locked(id), true)
  await f.restart()
  f.editor.intercept = undefined
  assert.equal((await f.call(name, move({ dx: -5 }))).reason, 'different_operation_pending')
  assert.equal((await f.call(name, move())).status, 'verified')
  assert.deepEqual(f.editor.calls, [lookup, list, translate, lookup, lookup])
  assert.equal(f.runtime.locked(id), false)
})

test('missing move receipt never leads to another relative write', async t => {
  const f = await fixture(t)
  f.editor.intercept = (tool, data) => tool === translate ? { moved: 0 } : data
  assert.equal((await f.call(name, move())).status, 'unknown')
  assert.equal((await f.call(name, move())).reason, 'missing_receipt_or_checkpoint')
  assert.deepEqual(f.editor.calls, [lookup, list, translate])
  assert.equal(f.runtime.locked(id), true)
})

const rotate = (angle_deg = 90, extra = {}) => ({ skill: 'rotate-component', input: { refdes: 'U1', angle_deg, ...extra } })
const spin = 'ecad_rotate_by_token_v1'

test('engineer preview checks the captured Host without dispatch, permits or reconnects', async t => {
  const f = await fixture(t)
  const exec = { agent: f.child, toolStep: ToolStep.capture(f.ctx.tools, f.child), signal: new AbortController().signal }
  const preview = (patch = {}, context = exec) => f.runtime.previewComponent({ ...adjustment, ...patch }, context)
  const result = preview()
  assert.equal(result.status, 'previewed')
  assert.deepEqual(result.steps.map(step => step.skill), ['find-component', 'move-component', 'rotate-component', 'find-component'])
  assert.equal(result.executable, false)
  assert.equal(preview({ authorized: true }).reason, 'invalid_input')
  assert.equal(preview({}, { ...exec, agent: f.controller }).reason, 'not_authorized')
  assert.equal(preview({}, { ...exec, toolStep: { declares: () => false } }).reason, 'required_tool_unavailable')
  assert.equal(preview({}, { ...exec, signal: AbortSignal.abort() }).reason, 'cancelled')
  assert.equal(f.runtime.status(id), undefined)
  f.bindings.dispose(id)
  assert.equal(preview().reason, 'binding_not_ready')
  assert.equal(f.bindings.describe(id), undefined)
  assert.deepEqual(f.editor.calls, [])
})

test('only the autonomous engineer can dispatch a read-only Runner preview', async t => {
  const f = await fixture(t)
  const tool = 'rededa_preview_component_plan'
  const definition = f.ctx.tools.get(tool, f.child)
  assert.ok(definition)
  assert.equal(f.ctx.tools.get(tool, f.controller), undefined)
  assert.equal(f.runtime.isDefinition(f.child, { ...definition }), false)
  const result = await f.call(tool, adjustment)
  assert.equal(result.status, 'previewed')
  assert.equal(result.executable, false)
  assert.equal(result.steps.length, 4)
  assert.equal((await definition.execute({ ...adjustment, authorized: true }, {
    agent: f.child, toolStep: ToolStep.capture(f.ctx.tools, f.child), signal: new AbortController().signal,
  })).reason, 'invalid_input')
  f.mode = 'supervised'
  assert.equal(f.ctx.tools.get(tool, f.child), undefined)
  assert.deepEqual(f.editor.calls, [])
  assert.equal(f.runtime.status(id), undefined)
})

const adjustment = { refdes: 'U1', dx: 5, dy: 0, unit: 'mm', angle_deg: -90 }
const simulate = 'rededa_simulate_component_plan'

test('development engineer simulation uses a fresh virtual U1 and never dispatches to the bound editor', async t => {
  const f = await fixture(t)
  assert.equal(f.ctx.tools.get(simulate, f.child), undefined)
  f.enableSimulation = true
  await f.restart()
  const definition = f.ctx.tools.get(simulate, f.child)
  assert.ok(definition)
  assert.equal(f.ctx.tools.get(simulate, f.controller), undefined)
  assert.equal(f.runtime.isDefinition(f.child, { ...definition }), false)
  f.editor.position = [999, 888]
  for (let i = 0; i < 2; i++) {
    const result = await f.call(simulate, adjustment)
    assert.equal(result.simulated, true)
    assert.equal(result.status, 'verified')
    assert.deepEqual(result.steps.map(s => s.status), Array(4).fill('verified'))
    assert.deepEqual(result.steps[3].result.position, [5142.5, 4447.5])
    assert.equal(result.steps[3].result.rotation, 270)
  }
  const missing = await f.call(simulate, { ...adjustment, refdes: 'C20' })
  assert.equal(missing.steps[0].status, 'not_found')
  assert.equal(missing.steps[1].status, 'not_started')
  const exec = { agent: f.child, signal: new AbortController().signal, toolStep: ToolStep.capture(f.ctx.tools, f.child) }
  assert.equal((await definition.execute({ ...adjustment, path: designPath }, exec)).reason, 'invalid_input')
  assert.equal((await definition.execute(adjustment, { ...exec, signal: AbortSignal.abort() })).reason, 'cancelled')
  f.bindings.dispose(id)
  assert.equal(f.ctx.tools.get(simulate, f.child), definition)
  assert.equal((await definition.execute(adjustment, exec)).status, 'verified')
  assert.equal(f.bindings.describe(id), undefined)
  assert.ok(f.ctx.tools.getAll(f.child).includes(definition))
  f.instance = { phase: 'failed' }
  assert.equal(f.ctx.tools.get(simulate, f.child), undefined)
  f.instance = { phase: 'ready' }
  f.mode = 'restricted'
  assert.equal(f.ctx.tools.get(simulate, f.child), undefined)
  assert.equal((await definition.execute(adjustment, exec)).reason, 'not_authorized')
  assert.deepEqual(f.editor.calls, [])
  assert.deepEqual(f.editor.position, [999, 888])
  assert.equal(f.runtime.status(id), undefined)
})

// Only this test fixture has a copperEditor and a private storage root.
function installSimulation(ctx, f) {
  const visible = agent => agent === f.child && f.runtime.available(agent)
  const definition = {
    name: simulate, description: '仅在模拟编辑器中调整器件并复核，不代表真实设计结果。',
    get parameters() { return ctx.tools.get('rededa_preview_component_plan', f.child).parameters },
    output: { schema: { type: 'object' }, render: (_, result) => [{ type: 'text', text: JSON.stringify(result) }] },
    presentCall: args => ({ card: 'generic', title: '模拟器件调整', rawInput: args }),
    async execute(request, exec) {
      const preview = f.runtime.previewComponent(request, exec)
      if (preview.status !== 'previewed') return { ...preview, simulated: true }
      const plan = { status: 'validated', steps: preview.steps }
      const result = await f.runtime.withSegment(exec, f.simulation.intent, plan, ({ admission, dispatch }) => runSequence(plan, {
        signal: exec.signal, checks: componentChecks, admission,
        dispatch: (step, index, guard) => dispatch(step, index, async callId => {
          f.guards.set(callId, guard)
          try {
            const batch = await ctx.tools.execute({ agent: exec.agent, toolStep: exec.toolStep, signal: exec.signal,
              calls: [{ type: 'tool-call', id: callId, name, arguments: JSON.stringify({ skill: step.skill, input: step.input }) }] })
            for (const context of batch.additionalContexts) exec.deferContext(context)
            if (batch.concluded) exec.concludeTurn()
            const response = batch.results[0].result
            return batch.concluded || response.isError ? { status: 'unknown', reason: 'dispatch_interrupted' } : response.value
          } finally { f.guards.delete(callId) }
        }),
      }))
      return { ...result, simulated: true }
    },
  }
  ctx.effect(() => ctx.tools.include({
    get: (key, agent) => key === simulate && visible(agent) ? definition : undefined,
    getAll: agent => visible(agent) ? [definition] : [],
  }), 'rededa: simulated editor only')
  return definition
}

for (const drift of [false, true]) {
  test(`engineer simulation: one outer tool call, drift=${drift}`, async t => {
    const f = await fixture(t)
    assert.equal(f.ctx.tools.get(simulate, f.child), undefined)
    f.simulation = { intent: 'fixture-request' }
    await f.restart()
    assert.equal(f.ctx.tools.get(simulate, f.controller), undefined)
    let reads = 0
    f.editor.intercept = (tool, data) => {
      if (tool === lookup && ++reads === 4 && drift) data.objects[0].position = [1, 2]
      return data
    }
    const report = await f.call(simulate, adjustment)
    assert.equal(report.simulated, true)
    assert.equal(report.status, drift ? 'stopped' : 'verified')
    assert.deepEqual(report.steps.map(row => row.status), drift
      ? ['verified', 'verified', 'blocked', 'not_started'] : Array(4).fill('verified'))
    if (drift) assert.equal(report.reason, 'placement_changed')
    else assert.equal(report.steps[3].result.rotation, 270)
    assert.equal((await f.call(simulate, adjustment)).reason, 'already_processed')
    assert.deepEqual(f.editor.calls.filter(tool => tool === spin || tool === translate), drift ? [translate] : [translate, spin])
    f.mode = 'supervised'
    assert.equal(f.ctx.tools.get(simulate, f.child), undefined)
  })
}

async function pilot(f, signal = new AbortController().signal, runId = 'intent-1', request = adjustment, resume = false) {
  const providers = [findComponent, moveComponent, rotateComponent]
  const selected = new Map(providers.map(method => [method.id, f.actions.get(method.id)]))
  const methods = resolveMethods(selected, capabilities, providers)
  const plan = checkComponentPlan(request, {
    methods, authorized: !!f.bindings.currentSession(id) && f.runtime.available(f.child), dependencies: new Set(selected.keys()),
  })
  const toolStep = ToolStep.capture(f.ctx.tools, f.child)
  return f.runtime.withSegment({ agent: f.child, toolStep }, runId, plan, ({ admission, dispatch, restored }) => runSequence(plan, {
    signal, checks: componentChecks, admission, restored,
    dispatch: (step, index, guard) => dispatch(step, index, async callId => {
      f.guards.set(callId, guard)
      try {
        return await f.call(name, { skill: step.skill, input: step.input }, { signal, toolStep, callId })
      } finally { f.guards.delete(callId) }
    }),
  }), resume ? recoverComponentMove : undefined)
}

// The parent owns the temporary storage. Exit 73 skips teardown and Runner finally blocks.
const crashCase = process.env.REDEDA_TEST_CRASH_POINT
if (crashCase && process.env.REDEDA_TEST_CRASH_ROOT) {
  test('isolated Runner crash worker', async t => {
    const f = await fixture(t, undefined, process.env.REDEDA_TEST_CRASH_ROOT)
    f.editor.intercept = (tool, reply) => {
      if (tool === translate || tool === spin) {
        appendFileSync(join(f.root, 'writes.log'), `${tool}\n`, { flush: true })
        if (tool === spin && crashCase === 'before-receipt') process.exit(73)
      }
      return reply
    }
    const call = f.call
    f.call = async (...args) => {
      const result = await call(...args)
      if (crashCase === 'after-move' && result.skill === 'move-component' && result.status === 'verified') process.exit(73)
      return result
    }
    await pilot(f)
    assert.fail('crash point not reached')
  })
} else {
  for (const point of ['after-move', 'before-receipt', 'drift']) {
    test(`Runner crash recovery: ${point}`, async t => {
      const root = await mkdtemp(join(tmpdir(), 'rededa-crash-'))
      t.after(() => rm(root, { recursive: true, force: true }))
      const env = { ...process.env, REDEDA_TEST_CRASH_POINT: point === 'drift' ? 'after-move' : point, REDEDA_TEST_CRASH_ROOT: root }
      delete env.NODE_TEST_CONTEXT
      const child = spawnSync(process.execPath, ['--test-name-pattern=^isolated Runner crash worker$', import.meta.filename], {
        env, stdio: 'inherit', timeout: 20000,
      })
      assert.ifError(child.error)
      assert.equal(child.status, 73)
      const moved = point !== 'before-receipt'
      const writes = readFileSync(join(root, 'writes.log'), 'utf8').trim().split('\n')
      assert.deepEqual(writes, moved ? [translate] : [translate, spin])
      const f = await fixture(t, undefined, root)
      const linked = await f.runtime.inspectWrites(id, 'intent-1')
      assert.deepEqual(linked.map(({ step, skill, phase }) => [step, skill, phase]), moved
        ? [[2, 'move-component', 'verified']]
        : [[2, 'move-component', 'verified'], [3, 'rotate-component', 'unknown']])
      assert.equal(new Set(linked.map(row => row.call)).size, writes.length)
      assert.deepEqual(await f.runtime.inspectWrites(id, 'different-intent'), [])
      assert.equal(f.runtime.status(id).phase, moved ? 'verified' : 'unknown')
      for (let attempt = 0; attempt < 2; attempt++) {
        const report = await pilot(f)
        assert.equal(report.reason, moved ? 'recovery_required' : 'design_locked')
        if (moved) assert.equal(report.completed, 1)
        else assert.equal((await pilot(f, undefined, 'different-intent')).reason, 'design_locked')
      }
      assert.deepEqual(f.editor.calls, [])
      t.diagnostic(`Before crash: ${writes.length} simulated writes. After reopen: zero editor calls.`)
      if (!moved) {
        const preview = f.runtime.previewComponent(adjustment, {
          agent: f.child, toolStep: ToolStep.capture(f.ctx.tools, f.child), signal: new AbortController().signal,
        })
        assert.equal(preview.reason, 'design_locked')
        assert.deepEqual(f.editor.calls, [])
      }
      const resume = () => pilot(f, undefined, 'intent-1', adjustment, true)
      if (!moved) {
        assert.equal((await resume()).reason, 'design_locked')
        assert.deepEqual(f.editor.calls, [])
        return
      }
      assert.equal((await pilot(f, undefined, 'intent-1', { ...adjustment, dx: 1 }, true)).reason, 'intent_conflict')
      if (point === 'drift') {
        assert.equal((await resume()).reason, 'recovery_state_changed')
        assert.deepEqual(f.editor.calls, [lookup])
        return
      }
      f.editor.position = [5142.5, 4447.5]
      f.editor.componentId++
      const resumed = await resume()
      assert.equal(resumed.status, 'verified')
      assert.equal(resumed.steps[1].restored, true)
      assert.equal(f.editor.rotation, 270)
      assert.equal((await resume()).reason, 'already_processed')
      assert.deepEqual(f.editor.calls.filter(tool => tool === spin || tool === translate), [spin])
      assert.deepEqual((await f.runtime.inspectWrites(id, 'intent-1')).map(row => row.step), [2, 3])
    })
  }
}

test('Runner simulation: exclusive between steps and durable across duplicate delivery', async t => {
  const f = await fixture(t)
  const call = f.call
  let observed = false
  f.call = async (...args) => {
    const result = await call(...args)
    if (result.skill === 'move-component') {
      observed = true
      assert.equal(f.runtime.locked(id), true)
      assert.equal((await pilot(f, undefined, 'other')).reason, 'design_locked')
      assert.equal(await f.runtime.reserveWrite({ agent: f.child }, {}), undefined)
      assert.equal((await f.runtime.invokeMethod(move(), { agent: f.child })).reason, 'design_locked')
    }
    return result
  }
  assert.equal((await pilot(f)).status, 'verified')
  assert.equal(observed, true)
  assert.equal(f.runtime.locked(id), false)
  await f.restart()
  const linked = await f.runtime.inspectWrites(id, 'intent-1')
  assert.deepEqual(linked.map(row => [row.step, row.phase]), [[2, 'verified'], [3, 'verified']])
  assert.notEqual(linked[0].call, linked[1].call)
  assert.equal((await pilot(f)).reason, 'already_processed')
  assert.equal((await pilot(f, undefined, 'intent-1', { ...adjustment, dx: 3 })).reason, 'intent_conflict')
  assert.equal(f.editor.calls.filter(tool => tool === translate || tool === spin).length, 2)
})

for (const [scenario, expected, writes] of [
  ['normal', 'verified', 2], ['drift', 'placement_changed', 1],
  ['lost-receipt', 'invalid_write_receipt', 2], ['final-mismatch', 'final_mismatch', 2],
  ['cancel', 'cancelled', 1], ['missing-tool', 'required_tool_unavailable', 0],
  ['disconnect', 'binding_changed', 1], ['reassign', 'project_changed', 1],
]) {
  test(`Runner simulation: ${scenario}`, async t => {
    const f = await fixture(t)
    const stop = new AbortController()
    if (scenario === 'missing-tool') {
      f.editor.tools.splice(f.editor.tools.findIndex(tool => tool.rawName === spin), 1)
      await f.restart()
    }
    let reads = 0
    f.editor.intercept = (tool, data) => {
      if (tool === lookup) {
        reads++
        if (scenario === 'drift' && reads === 4) data.objects[0].position = [1, 2]
        if (scenario === 'final-mismatch' && reads === 6) data.objects[0].rotation = 45
      }
      if (tool === spin && scenario === 'lost-receipt') return {}
      return data
    }
    if (['cancel', 'disconnect', 'reassign'].includes(scenario)) {
      const call = f.call
      f.call = async (...args) => {
        const result = await call(...args)
        if (result.skill === 'move-component') {
          if (scenario === 'cancel') stop.abort()
          if (scenario === 'disconnect') f.bindings.dispose(id)
          if (scenario === 'reassign') f.assignment.action = 'other'
        }
        return result
      }
    }
    const report = await pilot(f, stop.signal)
    const submissions = f.editor.calls.filter(tool => [translate, spin].includes(tool))
    t.diagnostic(`模拟 ${scenario}: ${report.status} ${report.reason ?? ''} | 写入 ${submissions.length}`)
    assert.equal(report.reason ?? report.status, expected)
    assert.deepEqual(submissions, [translate, spin].slice(0, writes))
    if (scenario === 'missing-tool') return assert.deepEqual(f.editor.calls, [])
    if (scenario === 'cancel') {
      await f.restart()
      assert.equal((await pilot(f)).reason, 'already_processed')
      assert.equal(f.editor.calls.filter(tool => tool === translate).length, 1)
    }
    assert.equal(report.steps.length, 4)
    if (scenario === 'normal') {
      assert.equal(reads, 6)
      assert.deepEqual(report.steps[3].result.position, [5142.5, 4447.5])
      assert.equal(report.steps[3].result.rotation, 270)
      assert.ok(report.steps.every(step => step.status === 'verified' && step.elapsedMs >= 0))
    } else if (scenario === 'lost-receipt') {
      assert.equal(report.status, 'unknown')
      await f.restart()
      assert.equal((await pilot(f)).reason, 'design_locked')
      assert.equal(f.editor.calls.filter(tool => tool === spin).length, 1)
    } else if (scenario === 'final-mismatch') assert.equal(report.status, 'unverified')
    else assert.equal(report.steps[3].status, 'not_started')
  })
}

test('a resumed child sees the capability only after both live binding and instance recovery', async t => {
  const f = await fixture(t)
  const old = f.ctx.tools.get(name, f.child)
  f.bindings.dispose(id)
  const gate = Promise.withResolvers()
  const discover = f.editor.adapter.discover
  f.editor.adapter.discover = async (...args) => { await gate.promise; return discover(...args) }
  try {
    f.bindings.ensure(id)
    assert.equal(f.ctx.tools.getAll(f.child).some(tool => tool.name === name), false)
    assert.equal(f.ctx.tools.get(name, f.child), undefined)
  } finally { gate.resolve() }
  assert.ok(await waitForBinding(f.bindings, id, AbortSignal.timeout(1000), 1000, 1))
  f.instance = { phase: 'failed', failureCode: 'BINDING_NOT_READY' }
  assert.equal(f.ctx.tools.get(name, f.child), undefined)
  assert.equal((await old.execute(rotate(), { agent: f.child, signal: new AbortController().signal })).reason, 'binding_not_ready')
  assert.deepEqual(f.editor.calls, [])
  f.instance = { phase: 'ready' }
  assert.equal((await f.call(name, rotate())).status, 'verified')
  assert.equal(f.editor.calls.filter(tool => tool === spin).length, 1)
})

test('rotation uses the post-move pivot and a fresh handle, then reads the angle across zero', async t => {
  const f = await fixture(t)
  f.editor.rotation = 300
  const moved = await f.call(name, move())
  const reply = t.mock.method(f.editor, 'reply')
  const result = await f.call(name, rotate())
  assert.equal(result.status, 'verified')
  assert.deepEqual(reply.mock.calls.map(c => c.arguments[0]), [lookup, list, spin, lookup])
  assert.deepEqual(reply.mock.calls[2].arguments[1], { tokens: ['component-4'], origin_x: 5142.5, origin_y: 4447.5, angle_deg: 90 })
  assert.deepEqual(result.evidence, { position: moved.evidence.after, units: 'mils', before: 300, after: 30,
    angle_deg: 90, side: 'top', footprint: 'VRB_D-6W', saved: false })
  assert.doesNotMatch(JSON.stringify(result), /component-4/u)
  assert.equal((await f.call(name, rotate(-45.5))).evidence.after, 344.5)
})

test('rotation rejects invalid angles, pivot overrides, stale or locked targets and incompatible schemas before writing', async t => {
  const f = await fixture(t)
  for (const angle of [0, 360, -360, 361, '90', null]) assert.equal((await f.call(name, rotate(angle))).status, 'blocked')
  for (const extra of [{ origin_x: 0 }, { tokens: ['stale'] }, { refdes: 'U*' }]) {
    assert.equal((await f.call(name, rotate(90, extra))).reason, 'invalid_input')
  }
  assert.deepEqual(f.editor.calls, [])
  for (const change of [{ locked: true }, { token: 'stale' }, { editable: false }]) {
    f.editor.intercept = (tool, data) => tool === list ? { ...data, objects: [{ ...data.objects[0], ...change }] } : data
    assert.equal((await f.call(name, rotate())).status, 'blocked')
  }
  f.editor.intercept = undefined
  f.ctx.tools.get(mcp(spin), f.child).parameters.properties.angle_deg.maximum = 45
  assert.equal((await f.call(name, rotate())).reason, 'incompatible_schema')
  assert.equal(f.editor.calls.includes(spin), false)
})

test('wrong rotation or changed position keeps writes locked until a matching read-only recovery', async t => {
  const f = await fixture(t)
  for (const change of [{ rotation: 0 }, { position: [1, 2] }, { side: 'bottom' }, { footprint: 'different' }]) {
    f.editor.intercept = (tool, data) => tool === lookup && f.editor.calls.includes(spin)
      ? { ...data, objects: [{ ...data.objects[0], ...change }] } : data
    assert.equal((await f.call(name, rotate())).status, 'unverified')
    assert.equal(f.runtime.locked(id), true)
  }
  await f.restart()
  f.editor.intercept = undefined
  assert.equal((await f.call(name, rotate(-90))).reason, 'different_operation_pending')
  assert.equal((await f.call(name, rotate())).status, 'verified')
  assert.equal(f.editor.calls.filter(tool => tool === spin).length, 1)
  assert.equal(f.runtime.locked(id), false)
})

test('a missing rotation receipt never repeats the relative edit across restart', async t => {
  const f = await fixture(t)
  f.editor.intercept = (tool, data) => tool === spin ? {} : data
  assert.equal((await f.call(name, rotate())).status, 'unknown')
  await f.restart()
  assert.equal((await f.call(name, rotate())).reason, 'missing_receipt_or_checkpoint')
  assert.deepEqual(f.editor.calls, [lookup, list, spin])
  assert.equal(f.runtime.locked(id), true)
})

test('only the autonomous child can merge independently of the development scenario', async t => {
  const f = await fixture(t)
  assert.equal(actions.has('pcb-min-loop'), false)
  assert.equal(f.ctx.tools.get(name, f.controller), undefined)
  const definition = f.ctx.tools.get(name, f.child)
  f.mode = 'restricted'
  assert.equal(f.ctx.tools.get(name, f.child), undefined)
  assert.equal((await definition.execute(mergeRequest, { agent: f.child })).status, 'blocked')
  f.mode = 'autonomous'
  const result = await f.call()
  assert.deepEqual(f.editor.calls, [list, check, apply, status, list])
  assert.equal(result.status, 'verified')
  assert.equal(result.object, 'shape-C')
  assert.equal(result.evidence.contourVerified, false)
  assert.deepEqual(f.runtime.status(id), { phase: 'verified' })
  assert.deepEqual(result.trace.map(item => item.tool), f.editor.calls)
})

test('unregistered, mismatched or write-backed query implementations cannot load', () => {
  const pair = new Map([findComponent, mergeCopper].map(method => [method.id, actions.get(method.id)]))
  assert.throws(() => resolveMethods(pair, capabilities, [mergeCopper]), /find-component/u)
  assert.throws(() => resolveMethods(pair, capabilities, [{ ...findComponent, tools: { lookup: apply } }, mergeCopper]), /find-component/u)
  assert.throws(() => resolveMethods(pair, capabilities, [findComponent]), /merge-copper/u)
  assert.throws(() => resolveMethods(pair, capabilities, [findComponent, { ...mergeCopper, version: 2 }]), /merge-copper/u)
})

test('invalid targets, policy denials, missing prerequisites and changed schemas prevent submission', async t => {
  const f = await fixture(t)
  const input = mergeRequest.input
  for (const change of [{ primary_token: 'shape-B' }, { net: 'OTHER' }, { subclass: 'ETCH/BOTTOM' }, { port: 10 }]) {
    assert.equal((await f.call(name, { ...mergeRequest, input: { ...input, ...change } })).status, 'blocked')
  }
  f.editor.intercept = (tool, data) => tool === check ? { ...data, mergeable: false } : data
  assert.equal((await f.call()).reason, 'not_mergeable')
  f.editor.intercept = undefined
  f.deny = mcp(apply)
  assert.equal((await f.call()).status, 'blocked')
  assert.equal(f.runtime.locked(id), false)
  f.deny = undefined
  const schema = f.ctx.tools.get(mcp(status), f.child).parameters
  schema.required = ['new_parameter']
  schema.properties.new_parameter = { type: 'string' }
  assert.equal((await f.call()).reason, 'incompatible_schema')
  f.editor.tools.splice(f.editor.tools.findIndex(tool => tool.rawName === status), 1)
  await f.restart()
  assert.equal((await f.call()).reason, 'required_tool_unavailable')
  assert.ok(!f.editor.calls.includes(apply))
})

test('a timeout locks direct editor writes across restart and a matching receipt permits only readback', async t => {
  const f = await fixture(t, { timeoutMs: 450, pollMs: 5 })
  f.editor.intercept = async (tool, data, signal) => {
    if (tool === status) await delay(1500, undefined, { signal })
    return data
  }
  const first = await f.call()
  assert.equal(first.status, 'unknown')
  assert.equal(first.object, undefined)
  assert.equal(f.editor.calls.filter(tool => tool === apply).length, 1)
  await f.restart()
  assert.equal(f.runtime.status(id).phase, 'unknown')
  f.editor.intercept = undefined
  assert.equal((await f.call(name, find('U1'))).reason, 'different_operation_pending')
  assert.equal((await f.call(mcp(apply), { primary_token: 'shape-A', shape_tokens: ['shape-B'] })).reason, 'pending_capability')
  assert.equal((await f.call(mcp('ecad_file_save_v1'), {})).reason, 'pending_capability')
  assert.equal((await f.call(name, { ...mergeRequest, input: { ...mergeRequest.input, net: 'OTHER' } })).reason, 'different_operation_pending')
  f.editor.tools.splice(f.editor.tools.findIndex(tool => tool.rawName === apply), 1)
  await f.restart()
  const recovered = await f.call()
  assert.equal(recovered.object, 'shape-C')
  assert.equal(f.runtime.locked(id), false)
  assert.deepEqual(f.editor.calls, [list, check, apply, status, status, list])
})

test('an interrupted submission without a receipt never adopts the last job or resends the request', async t => {
  const f = await fixture(t)
  f.editor.intercept = (tool, data) => {
    if (tool === apply) throw new Error('disconnected')
    return data
  }
  assert.equal((await f.call()).status, 'unknown')
  await f.restart()
  assert.equal((await f.call()).reason, 'missing_receipt_or_checkpoint')
  assert.equal((await f.call(mcp(apply), {})).reason, 'pending_capability')
  assert.deepEqual(f.editor.calls, [list, check, apply])
})

test('a different job, stale object or replacement editor never supplies a downstream token', async t => {
  const f = await fixture(t)
  f.editor.intercept = (tool, data) => tool === status ? { ...data, job_id: 41 } : data
  const mismatch = await f.call()
  assert.equal(mismatch.reason, 'job_mismatch')
  assert.equal(mismatch.object, undefined)
  f.editor.intercept = (tool, data) => tool === list ? { ...data, objects: [{ ...data.objects[0], token: 'shape-A' }] } : data
  const stale = await f.call()
  assert.equal(stale.status, 'unverified')
  assert.equal(stale.object, undefined)
  f.editor.generation = '1357'
  await f.restart()
  assert.equal((await f.call()).reason, 'editor_changed')
  assert.equal(f.runtime.locked(id), true)
  assert.deepEqual(f.editor.calls, [list, check, apply, status, status, list])
})

test('a concurrent attempt and cancellation during polling leave exactly one write', async t => {
  const f = await fixture(t)
  const stop = new AbortController()
  const invoked = Promise.withResolvers()
  f.editor.intercept = (tool, data) => {
    if (tool !== status) return data
    invoked.resolve()
    return { ...data, state: 'running' }
  }
  const first = executeModelToolFixture(f.ctx, {
    name, arguments: mergeRequest, callId: 'cancel', agent: f.child, signal: stop.signal,
  })
  await invoked.promise
  assert.equal((await f.call()).reason, 'capability_busy')
  stop.abort()
  assert.equal((await first).isError, true)
  assert.equal(f.runtime.locked(id), true)
  assert.equal(f.editor.calls.filter(tool => tool === apply).length, 1)
})

test('checkpoint storage failure leaves the editor unchanged', async t => {
  const f = await fixture(t)
  const table = f.ctx.storageDomain.get('rededa_capability_runs').table('latest')
  t.mock.method(table, 'put', async () => { throw new Error('simulated storage failure') })
  const result = await f.call()
  assert.equal(result.status, 'blocked')
  assert.equal(result.reason, 'checkpoint_unavailable')
  assert.deepEqual(f.editor.calls, [list, check])
})

test('permission loss after the check prevents the pending write even within one model step', async t => {
  const f = await fixture(t)
  f.editor.intercept = (tool, data) => {
    if (tool === check) f.mode = 'restricted'
    return data
  }
  assert.equal((await f.call()).status, 'blocked')
  assert.deepEqual(f.editor.calls, [list, check])
})

test('an explicit failed job is distinct from a missing receipt', async t => {
  const f = await fixture(t)
  f.editor.intercept = (tool, data) => tool === status ? { job_id: 42, state: 'failed' } : data
  assert.equal((await f.call()).status, 'failed')
  assert.deepEqual(f.editor.calls, [list, check, apply, status])
  assert.deepEqual(f.runtime.status(id), { phase: 'failed', failureCode: 'merge_failed' })
})
