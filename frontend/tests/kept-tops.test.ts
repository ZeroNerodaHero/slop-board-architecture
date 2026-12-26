import assert from 'node:assert/strict'
import { test } from 'node:test'

const session = new Map<string, string>()
const leaves: (() => void)[] = []
Object.assign(globalThis, {
  sessionStorage: { getItem: (key: string) => session.get(key) ?? null, setItem: (key: string, value: string) => void session.set(key, value) },
  window: { addEventListener: (name: string, run: () => void) => void (name === 'pagehide' && leaves.push(run)) }
})
const { keptTops } = await import('../src/infra/kept-tops.ts')

test('scroll places are there after a reload', () => {
  const tops = keptTops('one')
  tops.set('a', 40)
  tops.set('b', 0)
  for (const run of leaves) run()
  const again = keptTops('one')
  assert.deepEqual([again.get('a'), again.get('b'), again.get('c')], [40, 0, undefined])
  assert.equal(keptTops('two').get('a'), undefined)
})

test('the oldest places go first', () => {
  const tops = keptTops('many')
  for (let i = 0; i < 50; i++) tops.set(`p${i}`, i)
  tops.set('p0', 7)
  tops.set('p50', 50)
  assert.deepEqual([tops.get('p0'), tops.get('p1'), tops.get('p2'), tops.get('p50')], [7, undefined, 2, 50])
})
