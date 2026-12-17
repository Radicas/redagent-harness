/** Isolated, single-use acceptance driver; caller owns the verified new-board session and write authorization. */
import { lstat, realpath, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { z } from 'zod'
import { startEnvironment } from '../capabilities/start-environment.js'
import { coordinateExport } from '../capabilities/export-fpt-coordinates.js'
import { silkscreenCheck } from '../capabilities/silkscreen-check.js'
import { drawRectangleOutline } from '../capabilities/draw-rectangle-outline.js'
import { designMatches } from '../adapters/pcb.js'

function requireThat(ok, reason) {
  if (!ok) throw new Error(reason)
}

export async function early({ call, designPath, report, tools }) {
  const inventory = new Map()
  for (const tool of tools) {
    requireThat(tool.rawName && !inventory.has(tool.rawName), 'invalid_or_duplicate_tool')
    inventory.set(tool.rawName, tool)
  }
  function hasTool(name, args) {
    if (!inventory.has(name)) return false
    if (args === undefined) return true
    const schema = inventory.get(name).inputSchema
    try {
      return schema?.type === 'object' && Object.keys(args).every(k => Object.hasOwn(schema.properties ?? {}, k))
        && z.fromJSONSchema(schema).safeParse(args).success
    } catch { return false }
  }
  const invoke = (method, key, args = method.calls()[key]) => {
    const name = method.tools[key]
    requireThat(args && hasTool(name, args), `missing_or_incompatible:${name}`)
    return call(name, args)
  }
  async function query(method, input) {
    return method.query(input, async key => {
      try { return await invoke(method, key) }
      catch (error) {
        if (method.acceptsQueryError?.(key, error.structuredContent)) return error.structuredContent
        throw error
      }
    }, { hasTool, designPath })
  }
  let step = 0, phase = 'preflight', receipt
  const preflight = {}
  try {
    requireThat(isAbsolute(designPath) && /\.rpcb$/iu.test(designPath), 'invalid_design_path')
    const file = await lstat(designPath)
    requireThat(file.isFile() && file.size > 0 && (await realpath(designPath)).toLowerCase() === resolve(designPath).toLowerCase(), 'invalid_design_file')
    const environment = preflight.environment = await query(startEnvironment, {})
    requireThat(environment.status === 'verified', environment.reason)
    const { units, accuracy } = environment
    const input = { operation: 'preflight' }
    const coordinates = preflight.coordinates = await coordinateExport().localPreflight({ action: 'create', scenario: 'pcb-min-loop' })
    const silkscreen = preflight.silkscreen = await query(silkscreenCheck, input)
    requireThat(coordinates?.status === 'verified' && coordinates.pdfExecutable, coordinates?.reason ?? 'cli_exporter_missing')
    requireThat(silkscreen.status === 'verified', silkscreen.reason)
    requireThat(silkscreen.units === units && silkscreen.accuracy === accuracy, 'board_settings_changed')
    report(0, { status: 'verified', ...preflight })
    step = 1
    report(1, { ...environment, fileBytes: file.size, reusedPreflight: true })
    step = 2
    const method = drawRectangleOutline({ id: 'pcb-min-loop', lifecycle: 'development' })
    const args = method.input.parse({ x: 0, y: 0, width: 150, height: 100, unit: 'mm', layers: 'both' })
    const read = key => invoke(method, key)
    const prepared = await method.prepare(args, read, { previous: undefined })
    requireThat(prepared.status === 'ready', prepared.reason)
    const board = method.checkpoint.parse(prepared.checkpoint)
    requireThat(board.units === units && board.accuracy === accuracy, 'board_settings_changed')
    for (const [key, value] of Object.entries({ ...method.calls(), create: prepared.writeArgs })) {
      requireThat(hasTool(method.tools[key], value), `missing_or_incompatible:${method.tools[key]}`)
    }
    const directory = dirname(designPath)
    const record = (suffix, value) => writeFile(join(directory, `.redagent-early-${suffix}.json`),
      JSON.stringify(value), { flag: 'wx', flush: true })
    // The exclusive marker stays on disk even if the connection or process dies before a receipt.
    await record('intent', { designPath, args, board, stages: prepared.stages })
    const receipts = []
    for (const stage of prepared.stages) {
      phase = `configure:${stage}`
      const error = await method.configure(stage, read, board, receipt)
      requireThat(!error, error)
      requireThat(designMatches((await invoke(startEnvironment, 'design')).design, designPath), 'design_changed')
      phase = `create:${stage}`
      const data = await invoke(method, 'create', prepared.writeArgs)
      await record(stage, data)
      const accepted = method.receipt(data, args, board, receipt)
      requireThat(accepted, `invalid_receipt:${stage}`)
      receipt = method.receiptSchema.parse(accepted)
      receipts.push({ layer: data.last_result.layer, state: data.state, count: data.created_count, bbox: data.last_result.bbox })
    }
    phase = 'verify'
    const outline = await method.verify({ input: args, checkpoint: board, receipt }, read)
    requireThat(outline.status === 'mocked' && outline.gaps.length === 1 && outline.gaps[0].id === 'REDEDA-001'
      && outline.evidence.placementBoundsVerified && outline.evidence.layerObjectsVerified === false, outline.reason ?? 'unexpected_outline_result')
    report(2, { ...outline, receipts, requested: args })
    return { ...preflight, outline, units, accuracy }
  } catch (error) {
    const status = phase === 'preflight' ? 'blocked' : phase === 'verify' ? 'unverified' : 'unknown'
    report(step, { status, phase, reason: error.message, confirmedLayers: receipt?.layers ?? [], ...(step === 0 ? preflight : {}) })
    throw error
  }
}
