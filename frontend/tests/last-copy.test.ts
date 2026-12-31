import assert from 'node:assert/strict'
import { beforeEach, mock, test } from 'node:test'

await import('./alias.ts')

const texts = new Map<string, string>()
let full = false
let blocked = false
const storage = {
  getItem(key: string) {
    if (blocked) throw new Error('blocked')
    return texts.get(key) ?? null
  },
  setItem(key: string, text: string) {
    if (full || blocked) throw new Error('full')
    texts.set(key, text)
  },
  removeItem(key: string) {
    if (blocked) throw new Error('blocked')
    texts.delete(key)
  }
}
const page = Object.assign(new EventTarget(), { visibilityState: 'visible' })
const events = new EventTarget()
Object.assign(globalThis, { localStorage: storage, window: globalThis, document: page, addEventListener: events.addEventListener.bind(events) })

const { lastCopy } = await import('../src/infra/last-copy.ts')

const DAY = 86_400_000
const NOW = 1_800_000_000_000
const KEY = 'last:words'

mock.timers.enable({ apis: ['Date', 'setTimeout'], now: NOW })

let live: { data: string[]; at: number } | null = null
const make = (most = 1000) =>
  lastCopy<string[]>({
    name: 'words',
    most,
    now: () => live,
    slim: (words, share) => words.slice(0, Math.round(words.length * share)),
    open: (raw) => (Array.isArray(raw) && raw.every((word) => typeof word === 'string') ? raw : null)
  })

beforeEach(() => {
  texts.clear()
  full = false
  blocked = false
  live = null
})

const saved = (data: string[], at = NOW) => {
  live = { data, at }
  make().save()
  live = null
}

test('what is saved is read back by the next page', () => {
  saved(['a', 'b'])
  assert.deepEqual(make().read(), ['a', 'b'])
})

test('a copy that is broken, foreign, from another version, too old or from the future is thrown away', () => {
  for (const text of ['', 'x', `1 ${NOW} {"no":1}`, `1 ${NOW} ["a"`, `2 ${NOW} ["a"]`, `1 ${NOW - DAY} ["a"]`, `1 ${NOW + 120_000} ["a"]`]) {
    texts.set(KEY, text)
    assert.equal(make().read(), undefined, text)
    assert.equal(texts.has(KEY), false, text)
  }
  texts.set(KEY, `1 ${NOW - DAY + 1000} ["a"]`)
  assert.deepEqual(make().read(), ['a'])
})

test('an older tab never writes over a newer copy', () => {
  saved(['new'], NOW)
  saved(['old'], NOW - 5000)
  assert.deepEqual(make().read(), ['new'])
  saved(['newer'], NOW + 10)
  assert.deepEqual(make().read(), ['newer'])
})

test('a list that is too long is cut, and one that never fits is not kept', () => {
  live = { data: Array.from({ length: 100 }, (_, i) => `word ${i}`), at: NOW }
  make(600).save()
  const kept = make().read()!
  assert.ok(texts.get(KEY)!.length <= 600)
  assert.ok(kept.length > 10 && kept.length < 100)
  live = { data: ['x'.repeat(5000), 'y'], at: NOW + 1 }
  make(200).save()
  assert.ok((texts.get(KEY)?.length ?? 0) <= 200)
})

test('a full or blocked storage changes nothing for the page', () => {
  saved(['a'])
  full = true
  saved(['b'], NOW + 1)
  assert.equal(texts.has(KEY), false)
  blocked = true
  const copy = make()
  assert.equal(copy.read(), undefined)
  live = { data: ['c'], at: NOW + 2 }
  assert.doesNotThrow(copy.save)
  assert.doesNotThrow(copy.drop)
})

test('a change is saved some seconds later, and at once when the page is left', () => {
  const copy = make()
  live = { data: ['a'], at: NOW }
  copy.changed()
  assert.equal(texts.has(KEY), false)
  mock.timers.tick(7000)
  assert.deepEqual(make().read(), ['a'])
  live = { data: ['b'], at: NOW + 1 }
  copy.changed()
  events.dispatchEvent(new Event('pagehide'))
  assert.deepEqual(make().read(), ['b'])
  live = { data: ['c'], at: NOW + 2 }
  copy.changed()
  page.visibilityState = 'hidden'
  page.dispatchEvent(new Event('visibilitychange'))
  assert.deepEqual(make().read(), ['c'])
})

test('a change to the copy itself is told and saved with its old time', () => {
  saved(['a', 'gone'], NOW - 60_000)
  const copy = make()
  let told = 0
  copy.subscribe(() => told++)
  copy.patch((words) => words.filter((word) => word !== 'gone'))
  copy.patch((words) => words)
  assert.deepEqual(copy.read(), ['a'])
  assert.equal(told, 1)
  copy.save()
  assert.match(texts.get(KEY)!, new RegExp(`^1 ${NOW - 60_000} `))
  assert.deepEqual(make().read(), ['a'])
  copy.drop()
  assert.equal(copy.read(), undefined)
  assert.equal(texts.has(KEY), false)
})

test('a dropped copy is written again when the same words are still there', () => {
  const copy = make()
  live = { data: ['a'], at: NOW }
  copy.save()
  copy.drop()
  assert.equal(texts.has(KEY), false)
  copy.save()
  assert.deepEqual(make().read(), ['a'])
})
