/** Screen logical component origins against the placement box. No footprint or routing verdict. */
import { z } from 'zod'
import { designMatches } from '../adapters/pcb.js'
import { boardAccuracy, boardUnit } from './board-units.js'

const limit = 100
const settings = z.object({ unit: boardUnit, accuracy: boardAccuracy })
const alignment = z.object({
  status: z.literal('success'),
  data: z.object({
    operation: z.literal('get_auto_center_align_infos'), design_modified: z.literal(false),
    result: z.object({ boardOutline: z.object({ x0: z.int(), y0: z.int(), x1: z.int(), y1: z.int() }).nullable() }),
  }),
})
const page = z.object({
  offset: z.int().nonnegative(), total: z.int().min(0).max(100000), has_more: z.boolean(),
  objects: z.array(z.object({
    type: z.enum(['component', 'net']), name: z.string().min(1).max(128), units: boardUnit,
    token: z.string().min(1).max(64),
    match_count: z.literal(1), locatable_count: z.int(), locatable: z.boolean(),
    position: z.tuple([z.number(), z.number()]).nullable(), side: z.enum(['top', 'bottom']).nullable(),
  })).max(limit),
})
const lookup = object_type => ({ object_type, name: '*', match_mode: 'wildcard', offset: 0, limit })
const failed = reason => ({ status: 'failed', reason })

async function inventory(read, step, type, units, visit) {
  const names = new Set()
  const tokens = new Set()
  let total
  do {
    const offset = names.size
    const parsed = page.safeParse(await read(step, offset))
    if (!parsed.success) return false
    const data = parsed.data
    total ??= data.total
    if (data.offset !== offset || data.total !== total || data.objects.length !== Math.min(limit, total - offset)
      || data.has_more !== (offset + data.objects.length < total)) return false
    for (const item of data.objects) {
      if (item.type !== type || item.units !== units || item.locatable_count !== Number(item.locatable)
        || !item.name.trim() || names.has(item.name) || tokens.has(item.token) || !visit(item)) return false
      names.add(item.name)
      tokens.add(item.token)
    }
  } while (names.size < total)
  return true
}

/** Read one bounded summary. Identity and settings checks do not freeze the design across pages. */
export const layoutOverview = {
  id: 'layout-overview', version: 1,
  description: '只读布局概况，参数 {}。统计逻辑器件、网络、可定位性和面别，仅按器件原点与放置外接框粗筛，不判定真实越界或布局合格。',
  input: z.strictObject({}),
  tools: {
    design: 'ecad_design_inspect_v1', settings: 'design_setting_design_inspect_v1', alignment: 'get_auto_center_align_infos',
    components: 'design_findbyname_query_v1', nets: 'design_findbyname_query_v1',
  },
  calls: () => ({ design: {}, settings: {}, alignment: { label_layer: 'ASSEMBLY', side: 'TOP' },
    components: lookup('component'), nets: lookup('net') }),
  async query(_input, read, { designPath }) {
    const design = (await read('design'))?.design
    if (!designMatches(design, designPath)) return failed('open_design_mismatch')
    const initial = settings.safeParse(await read('settings'))
    if (!initial.success) return failed('invalid_board_settings')
    const { unit: units, accuracy } = initial.data
    const scale = 10 ** accuracy
    const frame = alignment.safeParse(await read('alignment'))
    if (!frame.success) return failed('invalid_outline_readback')
    const box = frame.data.data.result.boardOutline
    if (box && (box.x0 >= box.x1 || box.y0 >= box.y1)) return failed('invalid_outline_readback')
    const placementBounds = box && [[box.x0 / scale, box.y0 / scale], [box.x1 / scale, box.y1 / scale]]
    const components = { total: 0, locatable: 0, notLocatable: 0, top: 0, bottom: 0 }
    const originScreen = { insideOrOnBoundary: box ? 0 : null, outside: box ? 0 : null, unchecked: 0 }
    const valid = await inventory(read, 'components', 'component', units, item => {
      components.total++
      if (!item.locatable) {
        components.notLocatable++
        originScreen.unchecked++
        return item.position === null
      }
      if (!item.side || !item.position) return false
      const [x, y] = item.position.map(v => Math.round(v * scale))
      if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y) || x / scale !== item.position[0] || y / scale !== item.position[1]) return false
      components.locatable++
      components[item.side]++
      if (!box) originScreen.unchecked++
      else if (x < box.x0 || x > box.x1 || y < box.y0 || y > box.y1) originScreen.outside++
      else originScreen.insideOrOnBoundary++
      return true
    })
    if (!valid) return failed('invalid_component_inventory')
    const nets = { total: 0 }
    if (!await inventory(read, 'nets', 'net', units, () => { nets.total++; return true })) return failed('invalid_net_inventory')
    const final = settings.safeParse(await read('settings'))
    if (!final.success || final.data.unit !== units || final.data.accuracy !== accuracy) return failed('board_settings_changed')
    if (!designMatches((await read('design'))?.design, designPath)) return failed('open_design_mismatch')
    return { status: 'verified', designPath, designName: design.name, units, accuracy, placementBounds,
      components, nets, originScreen, scope: 'placement_aabb_origins_only', snapshotAtomic: false }
  },
}
