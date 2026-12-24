import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { replaceEqualDeep } from '@tanstack/query-core'

await import('./alias.ts')

const { applyCounts, archivedMoved, keepNewest } = await import('../src/app/board/counts.ts')

type Boards = NonNullable<Parameters<typeof applyCounts>[0]>
type Counts = Parameters<typeof keepNewest>[1]

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8')
const data = read('app/board/data.ts')
const side = read('app/home/side.tsx')

const TECH = { slug: 'tech', title: 'tech', hue: 142, slots: 150, threads: 2, posts: 10, images: 4, archived: 1, category: 'make' }

function boards(at = 100): Boards {
  return { boards: [TECH, { ...TECH, slug: 'anime' }], totals: { threads: 4, posts: 20, images: 8, archived: 2 }, at }
}

function counts(over: Partial<Counts> = {}): Counts {
  return { board: 'tech', threads: 2, posts: 10, images: 4, archived: 1, at: 200, ...over }
}

function tiles(data: Boards) {
  return data.boards.map(({ slug, hue, threads, category }) => ({ slug, hue, threads, category }))
}

test('a counts frame sets its board and the site totals', () => {
  const held = new Map<string, Counts>()
  keepNewest(held, counts({ threads: 3, posts: 12, images: 5 }))
  const start = boards()
  const next = applyCounts(start, held)!
  assert.deepEqual(next.boards[0], { ...TECH, threads: 3, posts: 12, images: 5 })
  assert.equal(next.boards[1], start.boards[1])
  assert.deepEqual(next.totals, { threads: 5, posts: 22, images: 9, archived: 2 })
})

test('an archive, a delete and a restore all land as the numbers the server counted', () => {
  const held = new Map<string, Counts>()
  let data = boards()
  for (const [at, over] of [
    [201, { threads: 1, posts: 7, images: 3, archived: 2 }],
    [202, { threads: 1, posts: 6, images: 2, archived: 2 }],
    [203, { threads: 2, posts: 9, images: 3, archived: 1 }]
  ] as const) {
    keepNewest(held, counts({ ...over, at }))
    data = applyCounts(data, held)!
  }
  assert.deepEqual(data.totals, { threads: 4, posts: 19, images: 7, archived: 2 })
})

test('an older frame never undoes a newer one, and a fetch newer than a frame wins', () => {
  const held = new Map<string, Counts>()
  assert.equal(keepNewest(held, counts({ posts: 15, at: 300 })), true)
  assert.equal(keepNewest(held, counts({ posts: 11, at: 250 })), false)
  assert.equal(keepNewest(held, counts({ posts: 15, at: 300 })), false)
  assert.equal(applyCounts(boards(), held)!.boards[0]!.posts, 15)
  const fetched = boards(400)
  assert.equal(applyCounts(fetched, held), fetched)
})

test('frames that change nothing keep the same data, so nothing re-renders', () => {
  const held = new Map<string, Counts>()
  keepNewest(held, counts())
  keepNewest(held, counts({ board: 'gone', posts: 99 }))
  const start = boards()
  assert.equal(applyCounts(start, held), start)
  assert.equal(applyCounts(undefined, held), undefined)
})

test('a burst of post frames is one change and leaves the treemap tiles as they were', () => {
  const held = new Map<string, Counts>()
  for (let i = 1; i <= 50; i++) keepNewest(held, counts({ posts: 10 + i, images: 4 + i, at: 200 + i }))
  assert.equal(held.size, 1)
  const start = boards()
  const next = applyCounts(start, held)!
  assert.equal(next.totals.posts, 70)
  const before = tiles(start)
  assert.equal(replaceEqualDeep(before, tiles(next)), before)
  keepNewest(held, counts({ threads: 3, posts: 61, at: 300 }))
  const grown = replaceEqualDeep(before, tiles(applyCounts(next, held)!))
  assert.notEqual(grown, before)
  assert.equal(grown[1], before[1])
})

test('only boards whose archived count moved drop their archive pages', () => {
  const start = boards()
  const held = new Map<string, Counts>()
  keepNewest(held, counts({ archived: 2 }))
  keepNewest(held, counts({ board: 'anime', posts: 11 }))
  assert.deepEqual(archivedMoved(start, applyCounts(start, held)), ['tech'])
  assert.deepEqual(archivedMoved(start, start), [])
  assert.deepEqual(archivedMoved(undefined, start), [])
})

test('every board:feed hook hears counts frames, batched into one write', () => {
  for (const hook of ['useFeedEvents', 'useFeedFrames', 'useBoardEvents']) {
    const body = data.slice(data.indexOf(`export function ${hook}`))
    assert.match(body.slice(0, body.indexOf('\n}\n')), /countsFrame\(frame\)/, hook)
  }
  assert.match(data, /if \(frame\.type !== 'board_counts'\) return/)
  assert.match(data, /if \(keepNewest\(heldCounts, frame\) && !countsTimer\) countsTimer = setTimeout\(flushCounts, COUNTS_MS\)/)
  assert.match(data, /return applyCounts\(await getBoards\(changed, againOptions\(boardKeys\.boards\)\), heldCounts\)/)
  assert.match(data, /if \(frame\.type === 'board_list'\) \{\n    void queryClient\.fetchQuery\(\{ \.\.\.boardsQuery, queryFn: \(\) => loadBoards\(frame\.at\), staleTime: 0 \}\)/)
  assert.match(data, /if \(opened\) for \(const queryKey of \[boardKeys\.boards/)
  assert.doesNotMatch(data, /countBoards|postCounts|stateCounts|unpostCounts/)
})

test('the treemap reads only the fields it draws', () => {
  assert.match(side, /useQuery\(\{ \.\.\.boardsQuery, select: tiles \}\)/)
  assert.match(side, /data\.boards\.map\(\(\{ slug, hue, threads, category \}\) => \(\{ slug, hue, threads, category \}\)\)/)
})

test('a board list change refetches past the edge cache, and the home stats read the counted totals', () => {
  const contract = read('contracts/get-boards.ts')
  assert.match(contract, /changed === undefined \? '\/api\/boards' : `\/api\/boards\?changed=\$\{changed\}`/)
  assert.match(side, /value: data\?\.totals\.posts/)
  for (const key of ['boards.length', 'totals.threads', 'totals.images', 'totals.archived']) assert.ok(side.includes(`value: data?.${key}`), key)
})
