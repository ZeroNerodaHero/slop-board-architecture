import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

await import('./alias.ts')

const { knownFilters, NO_FILTERS, readSeenFilters, writeSeenFilters } = await import('../src/contracts/board-filters.ts')

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8')
const stage = read('app/board/stage.tsx')
const skeleton = read('app/board/skeleton.tsx')
const thread = read('app/board/ThreadPage.tsx')
const prefs = read('app/board/prefs.tsx')

const local = { words: ['local'] }
const waiting = { isError: false }

test('filters are unknown until this device or the server says', () => {
  assert.equal(knownFilters(undefined, local, waiting, null), null)
  assert.equal(knownFilters('ann', local, waiting, null), null)
  assert.equal(knownFilters('ann', local, waiting, { me: 'bob', words: [] }), null)
})

test('filters seen on this device count at once', () => {
  assert.deepEqual(knownFilters(undefined, local, waiting, { me: 'ann', words: ['spoiler'] }), { words: ['spoiler'] })
  assert.deepEqual(knownFilters(undefined, local, waiting, { me: null, words: [] }), local)
  assert.deepEqual(knownFilters('ann', local, waiting, { me: 'ann', words: [] }), { words: [] })
  assert.deepEqual(knownFilters('ann', local, waiting, { me: 'ann', words: ['spoiler'] }), { words: ['spoiler'] })
})

test('the server answer wins, and a failed one stops the wait', () => {
  assert.deepEqual(knownFilters('ann', local, { data: { words: ['new'] }, isError: false }, { me: 'ann', words: ['old'] }), { words: ['new'] })
  assert.deepEqual(knownFilters('ann', local, { isError: true }, null), NO_FILTERS)
  assert.deepEqual(knownFilters(null, local, waiting, { me: 'ann', words: ['spoiler'] }), local)
})

test('seen filters round trip through this browser', () => {
  const kept = new Map<string, string>()
  globalThis.localStorage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value)
  } as Storage
  assert.equal(readSeenFilters(), null)
  writeSeenFilters({ me: 'ann', words: ['spoiler'] })
  assert.deepEqual(readSeenFilters(), { me: 'ann', words: ['spoiler'] })
  kept.set('boards:filters:seen', '{bad')
  assert.equal(readSeenFilters(), null)
})

test('useFilters says when the filters are known and remembers them', () => {
  assert.match(prefs, /return \{ filters, ready: known !== null, change \}/)
  assert.match(prefs, /const known = fresh \?\? held/)
  assert.match(prefs, /writeSeenFilters\(\{ me, words: remote\.data\.words \}\)/)
  assert.match(prefs, /writeSeenFilters\(\{ me: null, words: \[\] \}\)/)
})

test('the board stage draws its frame while it loads', () => {
  assert.doesNotMatch(stage, /<Navigate to="\/" replace \/> : null/)
  assert.match(stage, /<BoardSkeleton /)
  assert.match(stage, /if \(!board \|\| \(!open && !\(ready && \(archive \? archived\.settled : active\.settled\)\)\)\)/)
  assert.match(stage, /const listLoading = !ready \|\| !active\.settled/)
  assert.match(stage, /loading=\{listLoading\}/)
  assert.match(stage, /\(ready \? \(archive \? archived\.cards : active\.cards\) : \[\]\)/)
  assert.match(skeleton, /<PageFrame wide shell fit boardHead /)
  assert.match(stage, /<div className=\{STAGE\}>/)
})

test('a loading thread shows bones, not a blank pane', () => {
  assert.match(thread, /<ThreadBones \/>/)
  assert.doesNotMatch(thread, /onClose=\{\(\) => void retry\(\)\} \/> : null/)
})
