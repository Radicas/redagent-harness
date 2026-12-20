/** Keep one historical snapshot per live editor connection, never in a model or disk cache. */
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { captureSteps, snapshotCalls, snapshotTools, SnapshotEvidenceError } from './snapshot-capture.js'
import { indexSnapshot } from './snapshot-index.js'
import { schematicEvidence } from './schematic-source.js'

const point = z.array(z.number()).length(2)
const exact = z.string().min(1).max(128)
const claim = z.strictObject({ peer: exact, net: exact, viaNet: exact.optional(), other: exact.optional() })
  .refine(c => (c.other === undefined) === (c.viaNet === undefined))
const reportClaim = z.strictObject({ refdes: exact, peer: exact, net: exact, viaNet: exact.optional(), other: exact.optional() })
  .refine(c => (c.other === undefined) === (c.viaNet === undefined))
const input = z.strictObject({
  operation: z.enum(['capture', 'continue', 'validate', 'summary', 'components', 'nets', 'component', 'neighbors', 'net', 'region', 'outline', 'branches', 'trace', 'repeats', 'componentRoles', 'netRoles', 'anchors', 'module', 'brief', 'checkEvidence', 'reportEvidence', 'layoutGroups']),
  claims: z.array(claim).min(1).max(8).optional().describe('仅 checkEvidence：核对 refdes—net—peer，可同时给出 viaNet 和 other 核对第二段。'),
  reportClaims: z.array(reportClaim).max(32).optional().describe('仅 reportEvidence：逐项核对不同锚点的连接并生成结构化报告；空数组表示没有待核连接，不验证电路功能。'),
  target: z.string().min(1).max(128).optional().describe('trace 终点位号，必须不同于起点。'),
  maxMembers: z.int().min(2).optional().describe('只展开成员器件数不超过此值的网络。repeats 必填 2～32；branches/trace 可选，默认不筛。'),
  snapshotId: z.uuid().optional(), refdes: z.string().min(1).max(128).optional(), name: z.string().min(1).max(128).optional(),
  box: z.array(point).length(2).optional(), offset: z.int().nonnegative().optional(),
}).refine(q => (q.operation === 'capture') === (q.snapshotId === undefined)
  && (['componentRoles', 'layoutGroups'].includes(q.operation) || ['component', 'neighbors', 'branches', 'trace', 'module', 'brief', 'checkEvidence'].includes(q.operation) === (q.refdes !== undefined))
  && (q.operation === 'checkEvidence') === (q.claims !== undefined)
  && (q.operation === 'reportEvidence') === (q.reportClaims !== undefined)
  && (q.operation === 'trace') === (q.target !== undefined) && (q.target === undefined || q.target !== q.refdes)
  && (q.operation === 'repeats' ? q.maxMembers <= 32 : q.maxMembers === undefined || ['branches', 'trace'].includes(q.operation))
  && (['trace', 'netRoles'].includes(q.operation) || (q.operation === 'net') === (q.name !== undefined))
  && !(q.offset !== undefined && ((['componentRoles', 'layoutGroups'].includes(q.operation) && q.refdes !== undefined) || (q.operation === 'netRoles' && q.name !== undefined)))
  && (q.operation === 'region') === (q.box !== undefined)
  && (!q.box || q.box[0].every((v, i) => v <= q.box[1][i]))
  && (q.offset === undefined || !['capture', 'continue', 'validate', 'summary', 'trace', 'checkEvidence', 'reportEvidence'].includes(q.operation)))

// Compare values independently of the editor's enumeration order and transient object handles.
function fingerprint({ components, nets, pins, shapes, ...metadata }) {
  const hash = createHash('sha256').update(JSON.stringify(metadata))
  for (const rows of [components, nets, pins, shapes]) {
    hash.update(JSON.stringify(rows.map(row => JSON.stringify(row)).sort()))
  }
  return hash.digest('hex')
}

function begin(steps, { assignment, designPath, revision, hasTool }) {
  const row = { assignment, designPath, revision, snapshotId: randomUUID(), startedAt: new Date().toISOString(), reads: 0 }
  // Do not retain the previous turn's dispatch context between batches.
  row.iterator = steps((step, patch) => row.read(step, patch), designPath, Boolean(hasTool?.(snapshotTools.outline)))
  return row
}

/**
 * @param steps - Validated capture iterator, suspended only between completed reads.
 * @param batchSize - Maximum yielded reads per capability invocation.
 * @param readSchematic - Optional Host-configured reader for the bound design.
 * @returns A session-owned, read-only snapshot provider.
 */
export function projectSnapshot(steps = captureSteps, batchSize = 40, readSchematic) {
  const cache = new WeakMap()
  const expired = () => ({ status: 'blocked', reason: 'snapshot_unavailable' })
  return {
    id: 'project-snapshot', version: 1, input, tools: snapshotTools, calls: snapshotCalls, optionalReads: ['outline'],
    description: '只读快照：capture 新建，capturing 用 continue 和 snapshotId 续采。同编号：layoutGroups 分页查看布局分组候选或加 refdes 查单件，不授权移动；anchors 选锚点；分析电路先 brief 加 refdes，按需查 module、component、branches、neighbors，checkEvidence 核对连接；reportEvidence 逐项生成连接核验报告，均不核验功能。componentRoles/netRoles 查角色，repeats 找重复支路，trace 从 refdes 到 target，net 用 name，region 用板单位 box。改板后重采。',
    async query(request, read, context) {
      const { session, assignment, designPath, revision, live, timeoutMs = 60000 } = context
      const { operation } = request
      if (operation === 'capture') cache.set(session, begin(steps, context))
      let row = cache.get(session)
      if (!row || row.designPath !== designPath || row.assignment !== assignment || row.revision !== revision
        || (operation !== 'capture' && request.snapshotId !== row.snapshotId) || !live()) return expired()
      if (operation === 'validate') {
        if (!row.query) return { status: 'blocked', reason: 'capture_incomplete' }
        const prior = row
        row = begin(steps, context)
        row.snapshotId = prior.snapshotId
        row.prior = prior
        cache.set(session, row)
      }
      const metadata = { snapshotId: row.snapshotId, startedAt: row.startedAt, snapshotAtomic: false }
      if (!['capture', 'continue', 'validate'].includes(operation)) {
        if (!row.query) return { status: 'blocked', reason: 'capture_incomplete' }
        return { ...row.query(request), ...metadata, capturedAt: row.capturedAt, historical: true }
      }
      if (row.query) return expired()
      row.read = read
      const until = performance.now() + timeoutMs * 0.65
      try {
        for (let i = 0; i < batchSize; i++) {
          const next = await row.iterator.next()
          if (!live()) {
            cache.delete(session)
            return expired()
          }
          if (next.done) {
            row.digest = fingerprint(next.value)
            if (readSchematic) {
              try {
                row.schematic = await schematicEvidence(readSchematic, designPath, next.value)
              } catch (error) {
                console.warn('RedPCB schematic source unavailable:', error.code ?? error.name)
                row.schematic = { query: () => ({ status: 'source_error' }) }
              }
              if (!live() || cache.get(session) !== row) return expired()
            }
            if (row.prior) {
              if (row.digest !== row.prior.digest || row.schematic?.digest !== row.prior.schematic?.digest
                || row.schematic && !row.schematic.digest || row.prior.schematic && !row.prior.schematic.digest) {
                cache.delete(session)
                return { status: 'blocked', reason: 'snapshot_changed' }
              }
              cache.set(session, row.prior)
              return { ...metadata, status: 'verified', comparison: 'unchanged', scope: 'captured_fields_only',
                capturedAt: row.prior.capturedAt, checkedAt: new Date().toISOString(), startedAt: row.prior.startedAt }
            }
            const query = indexSnapshot(next.value, row.schematic)
            row.query = request => {
              const result = query(request)
              if (row.schematic && result.status === 'verified' && ['summary', 'component'].includes(request.operation)) {
                result.schematic = structuredClone(row.schematic.query(request))
              }
              return result
            }
            row.capturedAt = new Date().toISOString()
            delete row.iterator
            return { ...row.query({ operation: 'summary' }), ...metadata, capturedAt: row.capturedAt, historical: true }
          }
          row.reads++
          if (performance.now() >= until) break
        }
        return { ...metadata, status: 'capturing', reads: row.reads, next: 'continue' }
      } catch (error) {
        cache.delete(session)
        if (error instanceof SnapshotEvidenceError) return { status: 'failed', reason: error.message }
        throw error
      } finally {
        delete row.read
      }
    },
  }
}
