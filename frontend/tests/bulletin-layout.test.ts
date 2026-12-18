import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

await import('./alias.ts')

const { classifiedThreads, composeBulletin, holdPool, liveLayout, phoneBulletinHeight } = await import('../src/app/home/bulletin-service.ts')

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8')

const card = (board: string, slug: string, replies: number, excerpt: string, thumb: string | null = null) => ({
  slug,
  board,
  subject: slug,
  opNum: replies + 1,
  createdAt: 1,
  bumpedAt: 1,
  replies,
  images: 0,
  views: 0,
  sticky: false,
  sunk: false,
  excerpt,
  thumb
})

const text = (n: number) => Array.from({ length: n }, (_, i) => `line ${i} of a thread body`).join('\n')

function boardOf(name: string, count: number) {
  return Array.from({ length: count }, (_, i) => card(name, `${name}-${i}`, (i * 7) % 13, text(1 + (i % 10)), i % 3 === 0 ? `/img/${name}-${i}` : null))
}

const win = { width: 900, height: 620, seed: 12345, phone: false }
const rects = (layout: { placements: { id: string; col: number; row: number; colSpan: number; rowSpan: number }[] }) => layout.placements.map((p) => `${p.id}@${p.col},${p.row},${p.colSpan}x${p.rowSpan}`)

test('the bulletin waits for every board before it picks a layout', () => {
  const early = classifiedThreads([{ color: 'a', cards: boardOf('tech', 6) }], [])
  assert.equal(holdPool(null, early, false), null)
  const full = classifiedThreads(
    [
      { color: 'a', cards: boardOf('tech', 6) },
      { color: 'b', cards: boardOf('art', 9) }
    ],
    []
  )
  assert.equal(holdPool(null, full, true), full)
})

test('a held layout ignores boards that load late and new threads', () => {
  const first = classifiedThreads([{ color: 'a', cards: boardOf('tech', 12) }], [])
  const held = holdPool(null, first, true)!
  const late = classifiedThreads(
    [
      { color: 'a', cards: [card('tech', 'brand-new', 99, text(12), '/img/new'), ...boardOf('tech', 12)] },
      { color: 'b', cards: boardOf('art', 12) }
    ],
    []
  )
  assert.equal(holdPool(held, late, true), held)
  assert.notDeepEqual(rects(composeBulletin(win, late)), rects(composeBulletin(win, held)))
  const frame = composeBulletin(win, holdPool(held, late, true)!)
  assert.deepEqual(rects(liveLayout(frame, late)), rects(composeBulletin(win, held)))
})

test('a held layout still shows new replies inside its tiles', () => {
  const first = classifiedThreads([{ color: 'a', cards: boardOf('tech', 12) }], [])
  const frame = composeBulletin(win, first)
  const id = frame.placements[0]!.id
  const [board, slug] = id.split('/') as [string, string]
  const bumped = boardOf('tech', 12).map((c) => (c.slug === slug ? { ...c, replies: c.replies + 40 } : c))
  const reply = { kind: 'reply' as const, board, slug, postId: 77, text: 'fresh reply', images: [] }
  const next = classifiedThreads([{ color: 'a', cards: bumped }], [reply as never])
  const live = liveLayout(frame, next)
  assert.deepEqual(rects(live), rects(frame))
  assert.equal(live.items[id]!.replies, frame.items[id]!.replies + 40)
  assert.equal(live.items[id]!.tail[0]!.text, 'fresh reply')
  const other = frame.placements[1]!.id
  assert.equal(live.items[other], frame.items[other])
})

test('a thread that drops out keeps its tile', () => {
  const first = classifiedThreads([{ color: 'a', cards: boardOf('tech', 12) }], [])
  const frame = composeBulletin(win, first)
  const live = liveLayout(frame, [])
  assert.deepEqual(rects(live), rects(frame))
  assert.deepEqual(Object.keys(live.items), Object.keys(frame.items))
})

test('an empty bulletin fills once threads arrive', () => {
  const empty = holdPool(null, [], true)!
  assert.deepEqual(empty, [])
  assert.equal(holdPool(empty, [], true), empty)
  const pool = classifiedThreads([{ color: 'a', cards: boardOf('tech', 4) }], [])
  assert.equal(holdPool(empty, pool, true), pool)
})

test('the phone placeholder is as tall as the seven row bulletin', () => {
  const layout = composeBulletin({ width: 358, height: 0, seed: 1, phone: true }, [])
  assert.equal(layout.rows, 7)
  assert.equal(phoneBulletinHeight(358), 7 * Math.round(layout.cellH) + 6 * 6 + 14)
  assert.equal(phoneBulletinHeight(358), 939)
})

test('the home page subscribes to every board once', () => {
  const sources = ['app/home/bulletin.tsx', 'app/home/bulletin-window.ts', 'app/home/bulletin-terminal.tsx', 'app/home/bulletin-classifieds.tsx'].map(read).join('\n')
  assert.equal(sources.match(/useEveryBoardThreads\(/g)?.length, 1)
  assert.match(read('app/home/bulletin-window.ts'), /holdPool\(/)
})
