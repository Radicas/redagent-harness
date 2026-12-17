/** Development smoke only. Never invoke on a real design or retry a failed segment. */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, realpath, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, normalize } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { promisify } from 'node:util'
import { designMatches } from '../adapters/pcb.js'

const run = promisify(execFile)
const bin = 'C:\\RedEDA\\3.0\\RedECAD\\ecad\\bin'
const pdf = join(bin, 'pdf_out.exe'), plc = join(bin, 'plctxt.exe')
const key = path => normalize(path).toLowerCase()
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const exclusive = constants.COPYFILE_EXCL

async function regular(path) {
  const info = await lstat(path)
  assert.ok(info.isFile() && info.nlink === 1 && info.size > 0, `not a nonempty regular file: ${basename(path)}`)
  assert.equal(key(await realpath(path)), key(path))
  return { path, bytes: info.size }
}

async function emptyDirectory(path) {
  assert.ok((await lstat(path)).isDirectory())
  assert.equal(key(await realpath(path)), key(path))
  assert.deepEqual(await readdir(path), [])
}

// Identify the exact --input argument, never a substring match or a window title.
async function processEvidence(designPath, pid, generation, after = false) {
  const code = `
    $ErrorActionPreference='Stop'
    $target=$env:LOOP_BOUND_PATH
    $proc=Get-Process | Where-Object Id -eq ([int]$env:LOOP_BOUND_PID)
    if(!$proc -or $proc.StartTime.ToUniversalTime().Ticks.ToString() -cne $env:LOOP_BOUND_GEN){'gone';return}
    if($env:LOOP_EXIT_CHECK -eq 'yes'){'alive';return}
    $pattern='(?:^|\\s)"?--input"?\\s+(?:"'+[regex]::Escape($target)+'"|'+[regex]::Escape($target)+')(?:\\s|$)'
    $items=@(Get-CimInstance Win32_Process -Filter "Name='red_pcb.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Replace('/','\\') -match $pattern })
    if($items.Count -ne 1 -or $items[0].ProcessId -ne $proc.Id -or $proc.Path -ine 'C:\\RedEDA\\3.0\\RedECAD\\red_pcb.exe'){throw 'bound editor mismatch'}
    'matched'`
  const result = await run('pwsh.exe', ['-NoProfile', '-NonInteractive', '-Command', code], {
    windowsHide: true, timeout: 15000, env: { ...process.env, LOOP_BOUND_PATH: designPath,
      LOOP_BOUND_PID: String(pid), LOOP_BOUND_GEN: generation, LOOP_EXIT_CHECK: after ? 'yes' : 'no' },
  })
  return result.stdout.trim()
}

async function exportCopy(exe, snapshot, dest, count) {
  const cwd = await mkdtemp(join(tmpdir(), 'rededa-closed-loop-'))
  const isPdf = exe === pdf
  const args = isPdf ? ['input.rpcb', '-o', 'output.pdf'] : ['input.rpcb', 'scratch.rpcb', 'placements.txt']
  await writeFile(join(cwd, 'input.rpcb'), snapshot, { flag: 'wx' })
  await run(exe, args, { cwd, windowsHide: true, timeout: 90000, maxBuffer: 4194304 })
  const file = join(cwd, args.at(-1))
  await regular(file)
  const bytes = await readFile(file)
  let rows
  if (isPdf) assert.equal(bytes.subarray(0, 5).toString('ascii'), '%PDF-')
  else {
    rows = bytes.toString('utf8').split(/\r\n?|\n/u).filter(line => !/^\s*(?:$|UUNITS|#)/u.test(line)).length
    assert.equal(rows, count, 'placement row count differs from placed count')
  }
  await copyFile(file, dest, exclusive)
  const checked = await regular(dest)
  assert.equal(hash(await readFile(dest)), hash(bytes))
  return { ...checked, route: 'cli_after_save', executable: exe, exitCode: 0, rows, sha256: hash(bytes) }
}

export async function finish({ call, designPath, report, count, pid, generation, preflight }) {
  const path = normalize(designPath), dir = dirname(path), output = join(dir, 'export'), gerber = join(dir, 'gerber')
  assert.equal(process.platform, 'win32')
  assert.equal(key(dirname(dir)), key(join(homedir(), 'Downloads')))
  assert.match(basename(dir), /^rededa-minloop-[a-zA-Z0-9_-]{6}$/u)
  assert.equal(basename(path), 'minloop.rpcb')
  assert.ok(Number.isSafeInteger(count) && count > 0 && Number.isSafeInteger(pid) && pid > 0)
  assert.ok(typeof generation === 'string' && /^\d+$/u.test(generation))
  const route = preflight.coordinates
  assert.equal(route.status, 'verified')
  assert.equal(route.route, 'cli_after_save')
  assert.equal(route.editorError, 'PLCTXT_NATIVE_BINDING_MISMATCH')
  assert.equal(key(route.executable), key(plc))
  assert.equal(route.exported, false)
  const bound = async () => {
    assert.equal(await processEvidence(path, pid, generation), 'matched')
    assert.ok(designMatches((await call('ecad_design_inspect_v1', {})).design, path), 'open design mismatch')
  }
  await regular(path)
  await regular(pdf)
  await regular(plc)
  await emptyDirectory(output)
  await assert.rejects(lstat(gerber), { code: 'ENOENT' })
  await bound()
  await writeFile(join(dir, '.finish-intent.json'), JSON.stringify({ path, pid, generation, count, film: 'TOP' }), { flag: 'wx', flush: true })

  const inspect = await call('inspect_silkscreen_check', {})
  assert.equal(inspect.status, 'success')
  const config = inspect.data.config
  assert.ok(config && Array.isArray(config.source_layers) && Array.isArray(config.obstacle_layers))
  assert.equal(config.units, inspect.data.units)
  assert.equal(inspect.data.units, preflight.environment.units)
  assert.equal(inspect.data.accuracy, preflight.environment.accuracy)
  const drc = await call('run_silkscreen_check_drc', { mode: 'all', config })
  assert.equal(drc.status, 'success')
  assert.equal(drc.state, 'applied')
  assert.equal(drc.data.verification.status, 'verified')
  assert.deepEqual(drc.data.config, config)
  assert.ok(Number.isSafeInteger(drc.data.violations) && drc.data.violations >= 0)
  report(11, { status: 'verified', violations: drc.data.violations, verification: drc.data.verification,
    warnings: [...new Set([...(inspect.warnings ?? []), ...(drc.warnings ?? [])])], side: config.side })

  const zoom = await call('ecad_display_zoom_fit_v1', {})
  assert.equal(zoom.status, 'success')
  assert.equal(zoom.operation, 'fit')
  report(12, { status: 'verified', evidence: 'editor_reply', visualVerified: false, zoom })

  const defaults = await call('get_gerber_export_defaults', {})
  assert.equal(defaults.status, 'success')
  const { settings, films } = defaults.data
  assert.ok(settings && typeof settings.gerber_path === 'string')
  assert.equal(films.filter(f => f.film_name === 'TOP').length, 1)
  await mkdir(gerber)
  await emptyDirectory(gerber)
  const exported = await call('export_gerber', { settings: { ...settings, gerber_path: gerber },
    films: films.map(f => ({ ...f, need_export: Number(f.film_name === 'TOP') })) })
  assert.equal(exported.status, 'success')
  assert.equal(exported.data.native_result, 0)
  assert.equal(key(exported.data.gerber_path), key(gerber))
  assert.deepEqual(exported.data.exported_films, ['TOP'])
  const files = async () => {
    const names = (await readdir(gerber)).sort()
    assert.ok(names.includes('TOP.rgrb'), 'missing TOP output')
    return Promise.all(names.map(async name => {
      const item = await regular(join(gerber, name))
      return { ...item, sha256: hash(await readFile(item.path)) }
    }))
  }
  const gerbers = await files()
  report(13, { status: 'verified', film: 'TOP', files: gerbers, warnings: exported.warnings, manufacturingVerified: false })

  const usage = await call('pdf_usage', {})
  assert.equal(usage.status, 'success')
  assert.equal(usage.data.operation, 'pdf_usage')
  assert.match(usage.data.usage, /-o\s+output_name/u)
  let opened
  try { opened = await call('pdf_open', {}) }
  catch (error) {
    if (!error.structuredContent) throw error
    opened = error.structuredContent
  }
  if (opened.status === 'success') {
    await call('pdf_close', {})
    throw new Error('PDF channel opened; native route requires separate validation, no export submitted')
  }
  assert.equal(opened.status, 'error')
  assert.equal(opened.stage, 'open')
  assert.equal(opened.error.code, 'PDF_OPEN_FAILED')
  assert.equal(opened.error.native_return_code, 26001)
  report(14, { status: 'deferred', reason: opened.error.code, nativeCode: 26001, route: 'cli_after_save' })
  report(15, { status: 'deferred', reason: route.editorError, route: route.route })

  await emptyDirectory(output)
  await bound()
  const saved = await call('ecad_file_save_v1', {})
  assert.equal(saved.saved, true)
  assert.ok(['minloop', 'minloop.rpcb'].includes(saved.design))
  report(16, { status: 'verified', evidence: 'editor_reply', independentDiskCheck: false, saved, designPath: path })
  await regular(path)
  const snapshot = await readFile(path)
  const outputs = []
  for (const [step, exe, name] of [[14, pdf, 'minloop.pdf'], [15, plc, 'placements.txt']]) {
    const evidence = await exportCopy(exe, snapshot, join(output, name), count)
    outputs.push(evidence)
    report(step, { status: 'verified', ...evidence })
  }
  await bound()
  assert.deepEqual(await files(), gerbers)
  for (const file of outputs) assert.equal(hash(await readFile(file.path)), file.sha256)
  assert.equal(hash(await readFile(path)), hash(snapshot), 'saved file changed during export')
  const exit = await call('ecad_file_exit_v1', {})
  assert.equal(exit.scheduled, true)
  assert.ok(Number.isSafeInteger(exit.delay_ms) && exit.delay_ms >= 0 && exit.delay_ms <= 30000)
  await wait(exit.delay_ms)
  const deadline = Date.now() + 45000
  do {
    if (await processEvidence(path, pid, generation, true) === 'gone') {
      const evidence = { status: 'verified', pid, generation, exit, originalProcessGone: true }
      report(17, evidence)
      return evidence
    }
    await wait(1000)
  } while (Date.now() < deadline)
  report(17, { status: 'unknown', pid, generation, exit, originalProcessGone: false })
  throw new Error('Exit scheduled but original process still present; do not replay')
}
