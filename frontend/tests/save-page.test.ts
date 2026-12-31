import assert from 'node:assert/strict'
import { test } from 'node:test'

await import('./alias.ts')
const kept = new Map<string, string>()
let full = false
const box = {
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: (key: string, text: string) => {
    if (full) throw new Error('no room')
    kept.set(key, text)
  }
}
Object.defineProperty(globalThis, 'sessionStorage', { value: box, configurable: true, writable: true })
const before = [['a', 3], ['b', 1], ['c', 9], ['d', 2], ['e', 4], ['f', 7]]
kept.set('save-presses', JSON.stringify(before))
const { pressedNow } = await import('../src/infra/in-turn.ts')
const { SAVE_PAGE } = await import('../src/infra/save-page.ts')
const written = () => JSON.parse(kept.get('save-presses')!)

test('a press names the pages this tab showed before, and how many presses each had', () => {
  const first = pressedNow(5)
  assert.deepEqual([first.n, first.seen, first.after], [1, 5, before.slice(-4)])
  assert.deepEqual(written(), [...before.slice(-4), [SAVE_PAGE, 1]])
  assert.deepEqual(pressedNow().after, before.slice(-4))
  assert.deepEqual(written().at(-1), [SAVE_PAGE, 2], 'its own presses are counted, not named')
})

test('a page that comes back names the presses of the page that was shown meanwhile', () => {
  kept.set('save-presses', JSON.stringify([...written(), ['later', 6]]))
  assert.deepEqual(pressedNow().after!.at(-1), ['later', 6])
})

test('what cannot be read or written is left out, and the press still counts', () => {
  for (const odd of ['{', '7', 'null', '[1,["x"],["y","1"],[2,2],["z",1.5]]']) {
    kept.set('save-presses', odd)
    assert.deepEqual(pressedNow().after, [], odd)
  }
  full = true
  const { n } = pressedNow()
  assert.equal(pressedNow().n, n + 1)
  Object.defineProperty(globalThis, 'sessionStorage', { get: () => assert.fail('no storage'), configurable: true })
  assert.deepEqual([pressedNow().n, pressedNow().after], [n + 2, []])
})
