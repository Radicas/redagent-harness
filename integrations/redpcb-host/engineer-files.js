/** File scopes for the local Windows PCB editor. A missing rule does not authorize a tool. */
import { lstat, realpath, readdir } from 'node:fs/promises'
import { win32 as path } from 'node:path'

const blocked = Object.freeze({kind:'blocked'})
const simple = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const empty = value => simple(value) && Object.keys(value).length === 0
const device = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu
const local = value => typeof value === 'string' && /^[a-z]:[\\/]/iu.test(value) && value.slice(3).split(/[\\/]/u).every(p => p && !/[<>:"|?*\x00-\x1f]|[. ]$/u.test(p) && !device.test(p))
const identifier = value => typeof value === 'string' && /^k[A-Za-z0-9]+$/u.test(value)
const netEnums = new Set(['source','netlist_type','netlist_v3_type','import_mode','system_rules_input_option'])
const netFlags = new Set(['update_locked_footprint','remove_changed_tracks','define_custom_properties','overwrite_all_logical_data','reuse_existing_device_files'])
const segment = value => typeof value === 'string' && /^[\w .-]*$/u.test(value) && !value.includes('..') && !device.test(value)
// RedEDA returns a layer as CLASS/SUBCLASS, e.g. VIA CLASS/TOP. Film names remain filename segments.
function layerName(value) {
  if (typeof value !== 'string') return false
  const parts = value.split('/')
  return parts.length <= 2 && parts.every(part => segment(part) && part.trim() && part.trim() !== '.')
}

function safeSubclass(sub) {
  return simple(sub) && Object.entries(sub).every(([key,value]) =>
    Number.isFinite(value) || (key === 'parentname' && segment(value)) || (key === 'subname' && layerName(value)))
}

function safeFilm(film) {
  return simple(film) && segment(film.film_name) && !!film.film_name.trim()
    && Object.entries(film).every(([key,value]) => key === 'film_name' || Number.isFinite(value)
      || (key === 'subclasses' && Array.isArray(value) && value.every(safeSubclass)))
}

const statefulExports = new Set(['pdf_set', 'pdf_export', 'plctxt_set', 'plctxt_export'])

/** Keep board selection with the instance owner. Stateful exports need autonomous file access.
 * @param rawName Editor capability name.
 * @param autonomous Whether the controller granted autonomous engineering access.
 * @returns False for tools excluded regardless of their arguments.
 */
export function supportsEngineerFileTool(rawName, autonomous = false) {
  if (/^ecad_file_(?:new|open|save_as)(?:_|$)/u.test(rawName)) return false
  return autonomous || !statefulExports.has(rawName)
}

async function actual(value, directory) {
  if (process.platform !== 'win32' || !local(value)) return undefined
  const exact = path.normalize(value), resolved = await realpath(exact)
  if (resolved.toLowerCase() !== exact.toLowerCase()) return undefined
  const info = await lstat(exact)
  return (directory ? info.isDirectory() : info.isFile() && info.nlink === 1) ? resolved : undefined
}

/** Classify the actual editor arguments; re-evaluate immediately before dispatch after an approval wait.
 * @param rawName Editor capability name.
 * @param args Actual wire arguments.
 * @param designPath Host-verified current design path, not supplied by the model.
 * @param autonomous Whether the engineer can access local files without a per-file grant.
 * @returns An exact file scope, a denial, or undefined for tools handled by the action policy.
 */
export async function fileOperationScope(rawName, args, designPath, autonomous = false) {
  if (!supportsEngineerFileTool(rawName, autonomous)) return blocked
  if (['ecad_file_save_v1','ecad_file_exit_v1'].includes(rawName)) return empty(args) ? undefined : blocked
  if (autonomous && rawName === 'import_netlist') return undefined
  if (rawName !== 'import_netlist' && rawName !== 'export_gerber') return undefined
  if (!simple(args) || !local(designPath)) return blocked
  try {
    if (rawName === 'import_netlist') {
      if (!['kNetlist','kNetlistV3'].includes(args.source) || !Object.entries(args).every(([k,v]) => k === 'netlist_path' || (netEnums.has(k) && identifier(v)) || (netFlags.has(k) && typeof v === 'boolean'))) return blocked
      const file = await actual(args.netlist_path,false)
      if (!file || !/\.(?:net|tel|txt|asc)$/iu.test(file)) return blocked
      const options = Object.keys(args).filter(key => key !== 'netlist_path').sort().map(key => [key,args[key]])
      return {kind:'outside',scope:JSON.stringify([file,options]),label:`使用本次参数导入指定网表：${file}`}
    }
    // This editor writes under <design directory>/gerber even when passed a different gerber_path.
    const settings = args.settings
    if (!simple(settings) || !Array.isArray(args.films) || !args.films.every(safeFilm) || !Object.keys(args).every(k => ['settings','films'].includes(k)) || !Object.entries(settings).every(([k,v]) => k === 'gerber_path' || Number.isFinite(v) || (['prefix','suffix','format'].includes(k) && segment(v)))) return blocked
    const output = path.join(path.dirname(designPath),'gerber')
    if (!local(settings.gerber_path) || path.normalize(settings.gerber_path) !== output) return blocked
    if (!await actual(path.dirname(output),true)) return blocked
    // Refuse to overwrite existing outputs or follow a pre-existing link in the output directory.
    const existing = await lstat(output).catch(error => {
      if (error.code === 'ENOENT') return undefined
      throw error
    })
    if (existing && (!await actual(output,true) || (await readdir(output)).length)) return blocked
    return {kind:'inside',scope:output,label:`导出到当前设计的 Gerber 目录：${output}`}
  } catch (error) { return blocked } // Missing or inaccessible filesystem evidence cannot authorize the operation.
}
