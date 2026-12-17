/** Prepare an isolated test board for the development-only RedPCB scenario. */
import { mkdir, mkdtemp, open, copyFile, constants, lstat, realpath, readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { createReadStream } from 'node:fs'
import { createHash } from 'node:crypto'

const logic = 'kNetlistV3 / kNetlistV3Logic'

async function digest(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

/** Recheck the exact single-file directory before a staged V3 import. */
export async function validLoopImport(designPath, args, expected) {
  const folder = join(dirname(designPath), 'input')
  if (args.source !== 'kNetlistV3' || (args.netlist_v3_type ?? 'kNetlistV3Logic') !== 'kNetlistV3Logic'
    || typeof args.netlist_path !== 'string' || args.netlist_path.replaceAll('\\', '/') !== folder.replaceAll('\\', '/')) return false
  try {
    const files = await readdir(folder)
    if (files.length !== 1 || files[0] !== 'netlist.txt') return false
    const file = join(folder, files[0])
    const info = await lstat(file)
    return info.isFile() && info.nlink === 1 && await realpath(file) === file && await digest(file) === expected
  } catch { return false } // Missing or inaccessible input is not safe to submit.
}

const unavailable = reason => ({ status: 'unavailable', phase: 'validate', reason })

async function netlistFormat(path) {
  const input = await open(path, 'r')
  try {
    if (!(await input.stat()).isFile()) return undefined
    const { buffer, bytesRead } = await input.read(Buffer.alloc(512))
    const header = buffer.subarray(0, bytesRead)
    if (header.subarray(0, 12).toString() === 'REDEDA_MAGIC') return logic
    if (header.length && !header.includes(0) && header.toString().trim()) return 'kNetlist'
    return undefined
  } finally {
    await input.close()
  }
}

/**
 * Allocate fresh outputs and stage the selected V3 Logic file under the native reader's fixed name.
 * @param netlist - validated absolute path supplied by the controller.
 * @param scenario - enabled development action with the loaded scenario instructions.
 * @param signal - cancel before allocating a new test directory.
 * @param root - existing output parent, normally the user's Downloads folder.
 * @returns a create assignment or the preparation failure; never opens an editor.
 */
export async function prepareMinLoop(netlist, scenario, signal, root = join(homedir(), 'Downloads')) {
  let format
  try {
    format = await netlistFormat(netlist)
  } catch {
    return unavailable('netlist_unreadable')
  }
  if (!format) return unavailable('netlist_format_unknown')
  if (/[^\x20-\x7e]/u.test(root)) return unavailable('unsupported_native_create_path')
  signal.throwIfAborted()
  let directory
  try {
    directory = await mkdtemp(join(root, 'rededa-minloop-'))
    await mkdir(join(directory, 'export'))
  } catch {
    return unavailable('test_directory_unavailable')
  }
  const designPath = join(directory, 'minloop.rpcb')
  let input = `网表：${netlist}；格式：${format}`
  let netlistV3Sha256
  if (format === logic) {
    const folder = join(directory, 'input')
    const staged = join(folder, 'netlist.txt')
    try {
      await mkdir(folder)
      netlistV3Sha256 = await digest(netlist)
      await copyFile(netlist, staged, constants.COPYFILE_EXCL)
      if (await netlistFormat(staged) !== format) return unavailable('netlist_format_changed')
      if (await digest(staged) !== netlistV3Sha256) return unavailable('netlist_content_changed')
    } catch {
      return unavailable('netlist_stage_failed')
    }
    input = `格式：${format}；import_netlist 的 netlist_path 必须传目录 ${folder}，不要追加文件名。仅核对文件头时读取该目录下的 netlist.txt。原始输入（仅溯源，不用于导入）：${netlist}`
  }
  signal.throwIfAborted()
  return {
    status: 'prepared',
    designPath,
    assignment: {
      action: 'create',
      scenario: 'pcb-min-loop',
      ...(netlistV3Sha256 ? { netlistV3Sha256 } : {}),
      objective: `按下方已加载的 pcb-min-loop 场景和默认参数执行第 0–17 步。${input}。导出目录：${join(directory, 'export')}；Gerber：${join(directory, 'gerber')}。`,
      background: scenario.body,
      constraints: '仅操作本次新建的测试板。实例就绪后直接按步骤分批读取相关原子 skill，同批只读请求可并行。禁止重试结果未知的写操作。失败时立即说明步骤、错误和已发生的操作，不排查宿主源码。',
      acceptance: '按场景返回逐步证据、导出位置和保存、退出回执。最终答复会自动送达主控。',
    },
  }
}
