import assert from 'node:assert/strict'
import { test } from 'node:test'

const { agoShort } = await import('../src/utils/since.ts')

test('short ages fit a narrow table column', () => {
  const now = Date.parse('2026-12-19T12:00:00Z')
  const at = (ms: number) => new Date(now - ms).toISOString()
  assert.equal(agoShort(at(20e3), now), 'just now')
  assert.equal(agoShort(at(2 * 60e3), now), '2m')
  assert.equal(agoShort(at(59 * 60e3), now), '59m')
  assert.equal(agoShort(at(3 * 3600e3), now), '3h')
  assert.equal(agoShort(at(6 * 86400e3), now), '6d')
  assert.equal(agoShort(at(-5000), now), 'just now')
})
