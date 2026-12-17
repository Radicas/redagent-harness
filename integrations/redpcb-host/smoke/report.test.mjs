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
  for (const step of [3, 4, 9, 10, 15, 16, 17]) {
    const missing = structuredClone(events)
    missing[step].data = { status: 'verified' }
    assert.equal(summarize([...missing, end]).result, 'incomplete')
  }
  events[14].data.status = 'deferred'
  assert.equal(summarize([...events, end]).result, 'incomplete')
})
