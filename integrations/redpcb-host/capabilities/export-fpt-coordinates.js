/** Inspect the editor's placement export route without opening a channel or creating files. */
import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { installedRedPcb } from '../launcher.js'

const usage = z.object({
  status: z.literal('success'),
  data: z.object({ operation: z.literal('plctxt_usage'), usage: z.string().trim().min(1) }),
})
const mismatch = data => data?.status === 'error' && data.stage === 'usage'
  && data.error?.code === 'PLCTXT_NATIVE_BINDING_MISMATCH'
const exportTools = ['plctxt_open', 'plctxt_set', 'plctxt_get', 'plctxt_export', 'plctxt_close']

async function installedExporter(root, name) {
  const path = join(root, 'ecad', 'bin', name)
  const file = await lstat(path).catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  return file?.isFile() && file.size > 0 ? path : undefined
}

/** Inspect both default exporters for an authorized disposable-board assignment. */
export async function loopExporters(install = installedRedPcb) {
  try {
    const { root } = await install()
    const executable = await installedExporter(root, 'plctxt.exe')
    const pdfExecutable = await installedExporter(root, 'pdf_out.exe')
    return { ...(executable && { executable }), ...(pdfExecutable && { pdfExecutable }) }
  } catch {
    return { reason: 'exporter_check_failed' }
  }
}

/**
 * @param install - resolve the host's verified RedPCB installation.
 * @returns A preflight method; the caller still needs an authorized save before using the CLI.
 */
export function coordinateExport(install = installedRedPcb) {
  return {
    id: 'export-fpt-coordinates', version: 1,
    description: '仅预检器件坐标导出，参数 {"operation":"preflight"}。editor 表示可按技能操作，cli_after_save 须在获授权且确认保存后再导出。预检不会保存或导出。',
    input: z.strictObject({ operation: z.literal('preflight') }),
    tools: { usage: 'plctxt_usage' },
    async localPreflight(assignment) {
      if (assignment?.scenario !== 'pcb-min-loop' || assignment.action !== 'create') return
      const files = await loopExporters(install)
      if (files.reason) return { status: 'failed', reason: files.reason, exported: false }
      if (files.executable) return { status: 'verified', route: 'cli_after_save', ...files, exported: false }
    },
    calls: () => ({ usage: {} }),
    acceptsQueryError: (step, data) => step === 'usage' && mismatch(data),
    async query(_input, read, { hasTool }) {
      const result = await read('usage')
      if (mismatch(result)) {
        const evidence = { editorError: result.error.code, exported: false }
        let executable
        try {
          executable = await installedExporter((await install()).root, 'plctxt.exe')
        } catch (_installationCheckFailed) {
          return { status: 'failed', reason: 'exporter_check_failed', ...evidence }
        }
        return executable
          ? { status: 'verified', route: 'cli_after_save', executable, ...evidence }
          : { status: 'unavailable', reason: 'exporter_missing', ...evidence }
      }
      if (!usage.safeParse(result).success) return { status: 'failed', reason: 'invalid_plctxt_usage', exported: false }
      const missing = exportTools.filter(name => !hasTool(name))
      if (missing.length) return { status: 'unavailable', reason: 'export_tools_missing', missing, exported: false }
      return { status: 'verified', route: 'editor', exported: false }
    },
  }
}
