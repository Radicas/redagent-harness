import test from 'node:test'
import assert from 'node:assert/strict'
import { summarize, inspectRejectedRectangle } from './report.mjs'

test('a rejected rectangle collects only fresh readbacks and never grants success', async () => {
  const calls = []
  const evidence = await inspectRejectedRectangle(async (tool, args) => {
    calls.push([tool, args])
    return tool.endsWith('status_v1')
      ? { structuredContent: { error_code: 'CREATE_FAILED', phase: 'shape_create', created_count: 0 } }
      : { structuredContent: { data: { result: { boardOutline: null } } } }
  })
  assert.deepEqual(calls, [['design_copper_rect_cc_status_v1', {}],
    ['get_auto_center_align_infos', { label_layer: 'ASSEMBLY', side: 'TOP' }]])
  assert.deepEqual(evidence, { errorCode: 'CREATE_FAILED', phase: 'shape_create', createdCount: 0, boardOutline: null })
  assert.equal(summarize([{event: 'stop', diagnostic: evidence}]).result, 'incomplete')
  const unavailable = await inspectRejectedRectangle(async () => { throw Error('disconnected') })
  assert.equal(unavailable.unavailable, true)
})

test('a missing receipt, pending export or missing exit evidence cannot pass', () => {
  const events = Array.from({ length: 18 }, (_, step) => ({ step, ms: step * 10, data: { status: 'verified' } }))
  events[2].data = { status: 'mocked', gaps: [{ id: 'REDEDA-001' }] }
  const bbox = [[0, 0], [5905.5, 3937]]
  events[2].data.evidence = { placementBoundsVerified: true, layerObjectsVerified: false, bbox }
  events[2].data.receipts = ['DESIGN_OUTLINE', 'OUTLINE'].map((name, i) => ({
    layer: `BOARD GEOMETRY/${name}`, state: 'completed', count: i + 1, bbox,
  }))
  const artifact = { bytes: 1, sha256: 'a'.repeat(64) }
  events[13].data.files = [{ ...artifact, path: 'gerber/TOP.rgrb' }]
  for (const step of [14, 15]) Object.assign(events[step].data, artifact, { exitCode: 0 })
  events[3].data.counts = [202, 82]
  events[4].data.count = 202
  events[9].data.evidence = { targetsBefore: 2, targetsAfter: 1 }
  events[10].data.void_count_after = 1
  events[15].data.rows = 202
  events[16].data.saved = { saved: true }
  events[17].data.originalProcessGone = true
  const end = { event: 'end', ms: 180 }
  assert.equal(summarize(events).result, 'incomplete')
  assert.equal(summarize([...events, end]).result, 'smoke_with_mock')
  for (const step of [3, 4, 9, 10, 13, 14, 15, 16, 17]) {
    const missing = structuredClone(events)
    missing[step].data = { status: 'verified' }
    assert.equal(summarize([...missing, end]).result, 'incomplete')
  }
  for (const mutate of [
    rows => rows[2].data.receipts.pop(),
    rows => { rows[2].data.receipts[0].layer = 'BOARD GEOMETRY/OUTLINE' },
    rows => { rows[2].data.receipts[1].bbox = [[0, 0], [1, 1]] },
    rows => { rows[2].data.evidence.placementBoundsVerified = false },
    rows => { rows[13].data.files[0].path = 'gerber/rgrb_param.txt' },
    rows => { rows[14].data.bytes = 0 },
    rows => { rows[15].data.exitCode = 1 },
  ]) {
    const changed = structuredClone(events)
    mutate(changed)
    assert.equal(summarize([...changed, end]).result, 'incomplete')
  }
  events[14].data.status = 'deferred'
  assert.equal(summarize([...events, end]).result, 'incomplete')
})
