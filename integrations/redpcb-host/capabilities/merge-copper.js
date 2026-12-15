/** Check, submit once and verify a RedPCB merge against the same set of editable shapes. */
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'

const token = z.string().min(1).max(64).regex(/^\S+$/u)
const job = z.number().int().positive()
const point = z.tuple([z.number(), z.number()])
const bounds = z.tuple([point, point]).refine(([[x, y], [right, top]]) => x < right && y < top)
const shape = z.object({
  token, type: z.literal('shape'), editable: z.literal(true), locked: z.literal(false),
  net: z.string(), subclass: z.string(), bbox: bounds,
})
const page = z.object({
  total: z.number().int().nonnegative(), next_cursor: z.null(), units: z.string().min(1),
  objects: z.array(shape), unsupported_types: z.array(z.string()).length(0),
})
const input = z.strictObject({
  primary_token: token.describe('Current editable primary copper token.'),
  shape_tokens: z.array(token).min(1).max(32).describe('Other distinct copper tokens to merge into the primary.'),
  net: z.string().min(1).max(128).describe('Exact target net from object readback.'),
  subclass: z.string().min(1).max(64).describe('Exact target layer from object readback, e.g. ETCH/TOP.'),
})
const checkpoint = z.strictObject({
  total: z.number().int().positive(), units: z.string().min(1), bbox: bounds, existing: z.array(token),
})

function calls({ primary_token, shape_tokens, net, subclass }) {
  const targets = { primary_token, shape_tokens }
  return {
    list: {
      cursor: null, detail: 'summary', editable_only: true, filter: { nets: [net], types: ['shape'], subclasses: [subclass] },
      group_mode: 'member', locked: null, max_objects: 1000, order: 'canonical', page_size: 200,
      region: { kind: 'all' }, selectable_only: false, view: 'editable',
    },
    check: targets, apply: targets, status: {},
  }
}

function readPage(data, args) {
  const parsed = page.safeParse(data)
  if (!parsed.success) return
  const { objects, total } = parsed.data
  if (objects.length !== total || new Set(objects.map(item => item.token)).size !== total
    || objects.some(item => item.net !== args.net || item.subclass !== args.subclass)) return
  return parsed.data
}

function envelope(objects) {
  const edge = (end, axis, select) => select(...objects.map(item => item.bbox[end][axis]))
  return [[edge(0, 0, Math.min), edge(0, 1, Math.min)], [edge(1, 0, Math.max), edge(1, 1, Math.max)]]
}

const blocked = reason => ({ status: 'blocked', reason })
const unknown = reason => ({ status: 'unknown', reason })

/** Atomic provider registered by skill ID. Only the editor's apply operation mutates the design. */
export const mergeCopper = {
  id: 'merge-copper', version: 1, input, checkpoint, calls,
  description: '合并同一网络、同层的重叠铜皮。优先使用此能力，一次完成检查、提交、等待和对象读回。仅 verified 的 object 可用于后续编辑，不自动保存。',
  tools: {
    list: 'ecad_objects_list_v1', check: 'design_copper_merge_check_v1',
    apply: 'design_copper_merge_apply_v1', status: 'design_copper_merge_status_v1',
  },
  write: 'apply', verificationTools: ['status', 'list'],
  receipt(data, args) {
    const parsed = z.object({ queued: z.literal(true), job_id: job, saved: z.literal(false),
      subclass: z.literal(args.subclass), merged_count: z.literal(args.shape_tokens.length) }).safeParse(data)
    return parsed.success ? { jobId: parsed.data.job_id } : undefined
  },
  receiptSchema: z.strictObject({ jobId: job }),
  async prepare(args, read) {
    const tokens = [args.primary_token, ...args.shape_tokens]
    if (new Set(tokens).size !== tokens.length) return blocked('duplicate_target')
    const before = readPage(await read('list'), args)
    if (!before) return blocked('incomplete_object_list')
    const targets = before.objects.filter(item => tokens.includes(item.token))
    if (targets.length !== tokens.length) return blocked('target_mismatch')
    const check = await read('check')
    if (check?.mergeable !== true || check.shape_count !== tokens.length || check.subclass !== args.subclass) {
      return blocked('not_mergeable')
    }
    return { status: 'ready', checkpoint: { total: before.total, units: before.units, bbox: envelope(targets),
      existing: before.objects.map(item => item.token) } }
  },
  async verify({ input: args, checkpoint: before, receipt }, read, { signal, pollMs }) {
    const tokens = [args.primary_token, ...args.shape_tokens]
    let current
    for (;;) {
      current = await read('status')
      if (current?.job_id !== receipt.jobId) return unknown('job_mismatch')
      if (current.state === 'failed') return { status: 'failed', reason: 'merge_failed', jobId: receipt.jobId }
      if (current.state === 'completed') break
      if (!['queued', 'pending', 'running', 'processing'].includes(current.state)) return unknown('unexpected_job_state')
      await delay(pollMs, undefined, { signal })
    }
    const after = readPage(await read('list'), args)
    const merged = after?.objects.find(item => item.token === current.token)
    if (current.error_code !== null || current.saved !== false || !merged || before.existing.includes(merged.token)
      || after.units !== before.units || after.total !== before.total - tokens.length + 1
      || after.objects.some(item => tokens.includes(item.token))
      || !before.bbox.every((point, i) => point.every((value, j) => merged.bbox[i][j] === value))) {
      return { status: 'unverified', reason: 'merge_readback_mismatch', jobId: receipt.jobId }
    }
    return {
      status: 'verified', object: merged.token,
      evidence: { jobId: receipt.jobId, targetsBefore: tokens.length, targetsAfter: 1, layer: merged.subclass,
        net: merged.net, units: after.units, bbox: merged.bbox, saved: false, contourVerified: false },
    }
  },
}
