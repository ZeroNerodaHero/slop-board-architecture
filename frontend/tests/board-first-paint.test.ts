import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

await import('./alias.ts')

const { FILTERS_WAIT_MS, knownFilters, NO_FILTERS, readSeenFilters, writeSeenFilters } = await import('../src/contracts/board-filters.ts')

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8')
const stage = read('app/board/stage.tsx')
const skeleton = read('app/board/skeleton.tsx')
const thread = read('app/board/ThreadPage.tsx')
const prefs = read('app/board/prefs.tsx')
const data = read('app/board/data.ts')

const local = { words: ['local'] }
const waiting = { isError: false }

test('filters are unknown until the sign-in and its filters are known', () => {
  assert.equal(knownFilters(undefined, local, waiting, null), null)
  assert.equal(knownFilters(undefined, local, waiting, { me: 'ann', words: ['spoiler'] }), null)
  assert.equal(knownFilters(undefined, local, waiting, { me: null, words: [] }), null)
  assert.equal(knownFilters('ann', local, waiting, null), null)
  assert.equal(knownFilters('ann', local, waiting, { me: 'bob', words: [] }), null)
  assert.equal(knownFilters('ann', local, waiting, { me: null, words: [] }), null)
})

test('filters seen on this device count only for the same sign-in', () => {
  assert.deepEqual(knownFilters('ann', local, waiting, { me: 'ann', words: [] }), { words: [] })
  assert.deepEqual(knownFilters('ann', local, waiting, { me: 'ann', words: ['spoiler'] }), { words: ['spoiler'] })
  assert.deepEqual(knownFilters(null, local, waiting, { me: 'ann', words: ['spoiler'] }), local)
})

test('the server answer wins, and a failed or slow one stops the wait', () => {
  assert.deepEqual(knownFilters('ann', local, { data: { words: ['new'] }, isError: false }, { me: 'ann', words: ['old'] }), { words: ['new'] })
  assert.deepEqual(knownFilters('ann', local, { isError: true }, null), NO_FILTERS)
  assert.deepEqual(knownFilters('ann', local, waiting, null, true), NO_FILTERS)
  assert.deepEqual(knownFilters(undefined, local, waiting, null, true), local)
  assert.equal(FILTERS_WAIT_MS, 3000)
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
  writeSeenFilters({ me: 'ann', words: [], hiddenBoards: ['random'] })
  assert.deepEqual(readSeenFilters(), { me: 'ann', words: [], hiddenBoards: ['random'] })
  kept.set('boards:filters:seen', '{bad')
  assert.equal(readSeenFilters(), null)
})

test('useFilters says when the filters are known and remembers them', () => {
  assert.match(prefs, /return \{ filters, hiddenBoards, ready: known !== null, change \}/)
  assert.match(prefs, /const seen = useMemo\(\(\) => readSeenFilters\(\), \[me\]\)/)
  assert.match(prefs, /setTimeout\(\(\) => setGaveUp\(\{ me \}\), FILTERS_WAIT_MS\)/)
  assert.match(prefs, /writeSeenFilters\(\{ me, words: remote\.data\.words, hiddenBoards: remote\.data\.hiddenBoards \}\)/)
  assert.match(prefs, /writeSeenFilters\(\{ me: null, words: \[\] \}\)/)
})

test('the board stage draws its frame while it loads', () => {
  assert.doesNotMatch(stage, /<Navigate to="\/" replace \/> : null/)
  assert.match(stage, /<BoardSkeleton /)
  assert.match(stage, /const listReady = ready && \(archive \? archived\.settled : active\.settled\)/)
  assert.match(stage, /if \(!board \|\| \(!open && !listReady\)\)/)
  assert.match(data, /const unlisted = !listed && \(boards\.loaded \|\| !!boards\.failure\)/)
  assert.match(stage, /const listLoading = !listReady/)
  assert.match(stage, /loading=\{listLoading\}/)
  assert.match(stage, /mobile \|\| !ready \? \[\] : source\.filter/)
  assert.match(skeleton, /<PageFrame wide shell fit boardHead /)
  assert.match(stage, /<div className=\{STAGE\}>/)
})

test('the phone board stage shrinks to the space above the keyboard', () => {
  assert.match(skeleton, /max-md:h-\[calc\(var\(--vvh,100dvh\)-var\(--banner-h,0px\)-var\(--title-row,3\.5rem\)-1rem\)\]/)
  assert.doesNotMatch(skeleton, /max-md:h-\[calc\(100dvh-/)
})

test('the phone board page fits the screen without scrolling the page', () => {
  assert.match(read('shared-components/PageFrame.tsx'), /bleed \? 'px-0' : fit && boardHead \? 'px-4' : 'px-4 pb-8'/)
  assert.doesNotMatch(read('app/home/HomePage.tsx'), /<PageFrame[^>]*boardHead/)
})

test('a loading thread shows bones, not a blank pane', () => {
  assert.match(thread, /<ThreadBones \/>/)
  assert.doesNotMatch(thread, /onClose=\{\(\) => void retry\(\)\} \/> : null/)
})
