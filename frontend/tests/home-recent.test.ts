import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { setStage } from './fake-page.ts'

await setStage([], '/', /nothing\.tsx$/)

const { mostRows, RECENT_GAP, recentCols, recentRows } = await import('../src/app/home/recent-rows.ts')
const { lastKept } = await import('../src/infra/my-threads.ts')

const ACCOUNT = 'threads:mine:id-1'
const GUEST = 'threads:mine:guest'
const thread = (slug: string, at: number) => ({ board: 'tech', hue: 10, slug, subject: slug, archived: false, excerpt: null, at })
const all = () => true

const keep = (lists: Record<string, ReturnType<typeof thread>[]>) => {
  const texts = new Map(Object.entries(lists).map(([key, opened]) => [key, JSON.stringify({ opened, posted: [] })]))
  Object.assign(globalThis, { localStorage: Object.assign(Object.create({ getItem: (key: string) => texts.get(key) ?? null }), Object.fromEntries(texts)) })
}

test('five in a row, fewer only where five are too narrow to read', () => {
  assert.deepEqual([240, 280, 340, 420, 520].map(recentCols), [3, 4, 5, 5, 5])
  assert.equal(recentCols(0), 3)
  for (let width = 240; width < 600; width++) {
    const cols = recentCols(width)
    assert.ok((width - RECENT_GAP * (cols - 1)) / cols >= 62, `${width}`)
  }
})

test('one row up to five threads, two rows from six, none without a thread', () => {
  assert.deepEqual([0, 1, 5, 6, 10].map((count) => recentRows(count, 5)), [0, 1, 1, 2, 2])
  assert.equal(recentRows(10, 3), 2)
})

test('a low window keeps one row, so that two groups still fit', () => {
  const need = 2 * 72 + 6 + 64
  assert.equal(mostRows(need + 2 * 56 + 6, 72, 400), 2)
  assert.equal(mostRows(need + 2 * 56 + 5, 72, 400), 1)
  assert.equal(mostRows(need + 2 * 44 + 6, 72, 300), 2)
  assert.equal(mostRows(0, 72, 300), 1)
  assert.equal(recentRows(10, 5, 1), 1)
  assert.equal(recentRows(0, 5, 1), 0)
})

test('before the login is known the room is kept for the list on the device', () => {
  keep({})
  assert.equal(lastKept(all), 0)
  keep({ [GUEST]: [thread('a', 1), thread('b', 2)] })
  assert.equal(lastKept(all), 2)
  keep({ [GUEST]: [thread('a', 1)], [ACCOUNT]: [thread('a', 1), thread('b', 2), thread('c', 3)], 'settings.shape': [] })
  assert.equal(lastKept(all), 3)
  assert.equal(lastKept(({ slug }) => slug !== 'b'), 2)
})

test('a browser that keeps nothing has no recent threads', () => {
  const closed = new Proxy(
    {},
    {
      get() {
        throw new Error('closed')
      },
      ownKeys() {
        throw new Error('closed')
      }
    }
  )
  Object.assign(globalThis, { localStorage: closed })
  assert.equal(lastKept(all), 0)
})

test('recent stands between the boards and the groups, on the computer home only', () => {
  const read = (path: string) => readFileSync(new URL(`../src/app/home/${path}`, import.meta.url), 'utf8')
  assert.match(read('HomePage.tsx'), /<BoardCats \/>\s*<\/Part>\s*<Recent \/>\s*<div ref=\{box\}/)
  assert.doesNotMatch(read('PhoneHome.tsx'), /home\/recent/)
})
