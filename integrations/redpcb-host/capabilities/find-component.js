/** Resolve one exact RedPCB reference designator without publishing editor handles. */
import { z } from 'zod'

const pageSize = 2
const page = z.object({
  offset: z.literal(0), total: z.int().nonnegative(), has_more: z.boolean(),
  objects: z.array(z.object({
    type: z.literal('component'), name: z.string(), match_count: z.int().positive().optional(),
    locatable_count: z.int().nonnegative().optional(), locatable: z.boolean(),
    position: z.tuple([z.number(), z.number()]).nullish(),
    units: z.string().min(1).optional(), rotation: z.number().nullish(),
    side: z.string().min(1).nullish(), footprint: z.string().min(1).nullish(),
  })).max(pageSize),
})

/** Only a unique, locatable match with complete placement metadata supplies coordinates. */
export const findComponent = {
  id: 'find-component', version: 1,
  description: '按位号精确查找一个器件，只读。仅 verified 返回位置和角度，不返回编辑标识。',
  input: z.strictObject({
    refdes: z.string().min(1).max(128).regex(/^[^\s*?]+$/u).describe('区分大小写的完整器件位号，例如 U1。'),
  }),
  tools: { lookup: 'design_findbyname_query_v1' },
  async query(input, read) {
    return this.interpret(await read('lookup'), input)
  },
  calls({ refdes }) {
    return { lookup: { object_type: 'component', name: refdes, match_mode: 'exact', offset: 0, limit: pageSize } }
  },
  interpret(data, { refdes }) {
    const invalid = { status: 'failed', reason: 'invalid_query_response', refdes }
    const parsed = page.safeParse(data)
    if (!parsed.success) return invalid
    const { total, objects, has_more } = parsed.data
    if (objects.length !== Math.min(total, pageSize) || has_more !== (total > pageSize)
      || objects.some(item => item.name !== refdes)) return invalid
    if (total === 0) return { status: 'not_found', refdes }
    const item = objects[0]
    if (total > 1 || item.match_count > 1) return { status: 'ambiguous', refdes, count: Math.max(total, item.match_count ?? 1) }
    const { locatable, position, units, rotation, side, footprint } = item
    if (item.locatable_count !== undefined && item.locatable_count !== Number(locatable)) return invalid
    if (!locatable) return position == null ? { status: 'not_locatable', refdes, locatable } : invalid
    if (!position || !units || rotation == null || !side || !footprint) return invalid
    return { status: 'verified', refdes, position, units, rotation, side, footprint, locatable }
  },
}
