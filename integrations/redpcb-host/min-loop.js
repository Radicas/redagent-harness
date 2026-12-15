/** Prepare an isolated test board for the development-only RedPCB scenario. */
import { mkdir, mkdtemp, open } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

const unavailable = reason => ({ status: 'unavailable', phase: 'validate', reason })

async function netlistFormat(path) {
  const input = await open(path, 'r')
  try {
    if (!(await input.stat()).isFile()) return undefined
    const { buffer, bytesRead } = await input.read(Buffer.alloc(512))
    const header = buffer.subarray(0, bytesRead)
    if (header.subarray(0, 12).toString() === 'REDEDA_MAGIC') return 'kNetlistV3 / kNetlistV3Logic'
    if (header.length && !header.includes(0) && header.toString().trim()) return 'kNetlist'
    return undefined
  } finally {
    await input.close()
  }
}

/**
 * Read only the requested input header and allocate fresh output paths before delegation.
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
  return {
    status: 'prepared',
    designPath,
    assignment: {
      action: 'create',
      scenario: 'pcb-min-loop',
      objective: `按下方已加载的 pcb-min-loop 场景和默认参数执行第 0–17 步。网表：${netlist}；格式：${format}。导出目录：${join(directory, 'export')}；Gerber：${join(directory, 'gerber')}。`,
      background: scenario.body,
      constraints: '仅操作本次新建的测试板。实例就绪后直接按步骤分批读取相关原子 skill，同批只读请求可并行。禁止重试结果未知的写操作。失败时立即说明步骤、错误和已发生的操作，不排查宿主源码。',
      acceptance: '按场景返回逐步证据、导出位置和保存、退出回执。最终答复会自动送达主控。',
    },
  }
}
