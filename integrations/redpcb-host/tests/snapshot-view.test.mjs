import test from 'node:test'
import assert from 'node:assert/strict'
import { renderSnapshot } from '../smoke/snapshot-view.mjs'

test('offline view escapes script delimiters and excludes handles and filesystem details', () => {
  const html = renderSnapshot({ designName: '</script><script>unsafe()', units: 'mils', components: [], shapes: [],
    pins: [], nets: [], designPath: 'private-file', token: 'private-handle', placementBounds: null })
  assert.doesNotMatch(html, /<script>unsafe|private-file|private-handle/)
  assert.match(html, /default-src 'none'/)
  assert.match(html, /未读取真实板边/)
})
