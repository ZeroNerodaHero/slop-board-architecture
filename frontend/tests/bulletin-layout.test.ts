import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

await import('./alias.ts')

const { bulletinFrame, bulletinView, classifiedThreads, composeBulletin, holdPool, liveLayout } = await import('../src/app/home/bulletin-service.ts')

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

const base = { held: null, pool: [], listed: true, settled: false, waited: false, failed: false }

test('the box shows outlines until boards settle, then tiles once', () => {
  const pool = classifiedThreads([{ color: 'a', cards: boardOf('tech', 6) }], [])
  assert.deepEqual(bulletinView({ ...base, listed: false }), { held: null, show: 'outline', waiting: false })
  assert.deepEqual(bulletinView({ ...base, pool }), { held: null, show: 'outline', waiting: true })
  const done = bulletinView({ ...base, pool, settled: true })
  assert.deepEqual(done, { held: pool, show: 'tiles', waiting: false })
  const capped = bulletinView({ ...base, pool, waited: true })
  assert.equal(capped.show, 'tiles')
  assert.equal(bulletinView({ ...base, waited: true }).show, 'outline')
})

test('every board failing keeps the full box with a retry, never an empty grid', () => {
  const dead = bulletinView({ ...base, settled: true, failed: true })
  assert.equal(dead.show, 'failed')
  assert.deepEqual(dead.held, [])
  assert.equal(dead.waiting, false)
  assert.equal(bulletinView({ ...base, held: dead.held, settled: true, failed: true }).held, dead.held)
  const pool = classifiedThreads([{ color: 'a', cards: boardOf('tech', 4) }], [])
  const back = bulletinView({ ...base, held: dead.held, pool, settled: true })
  assert.deepEqual(back, { held: pool, show: 'tiles', waiting: false })
})

test('a retry from the failed box shows outlines, then fills from every board', () => {
  const dead = bulletinView({ ...base, settled: true, waited: true, failed: true })
  assert.equal(dead.show, 'failed')
  const refetching = bulletinView({ ...base, held: dead.held, settled: false, waited: true, failed: false })
  assert.equal(refetching.show, 'outline')
  const first = classifiedThreads([{ color: 'a', cards: boardOf('tech', 3) }], [])
  const partial = bulletinView({ ...base, held: dead.held, pool: first, settled: false, waited: true })
  assert.equal(partial.show, 'outline')
  assert.equal(partial.held, dead.held)
  const all = classifiedThreads(
    [
      { color: 'a', cards: boardOf('tech', 3) },
      { color: 'b', cards: boardOf('art', 9) }
    ],
    []
  )
  const filled = bulletinView({ ...base, held: partial.held, pool: all, settled: true, waited: true })
  assert.deepEqual(filled, { held: all, show: 'tiles', waiting: false })
})

test('slots without a thread keep their outline', () => {
  const few = classifiedThreads([{ color: 'a', cards: boardOf('tech', 2) }], [])
  const layout = composeBulletin(win, few)
  const outline = bulletinFrame(win)
  assert.equal(layout.placements.length + layout.gaps.length, outline.placements.length)
  const cells = (list: { col: number; row: number; colSpan: number; rowSpan: number }[]) => list.map((p) => `${p.col},${p.row},${p.colSpan}x${p.rowSpan}`).sort()
  assert.deepEqual(cells([...layout.placements, ...layout.gaps]), cells(outline.placements))
  assert.ok(layout.gaps.length > 0)
})

test('a failed board list shows the retry before anything is held', () => {
  assert.deepEqual(bulletinView({ ...base, listed: false, failed: true }), { held: null, show: 'failed', waiting: false })
})

test('a site with no threads says so instead of loading forever', () => {
  const none = bulletinView({ ...base, settled: true })
  assert.equal(none.show, 'empty')
  assert.equal(bulletinView({ ...base, held: none.held, settled: true }).show, 'empty')
})

test('the board error dialog only opens over tiles, so the box retry is never doubled', () => {
  assert.match(read('app/home/bulletin.tsx'), /source\.failure && source\.show === 'tiles'/)
})

test('the slow board timer stops once the layout is held', () => {
  const pool = classifiedThreads([{ color: 'a', cards: boardOf('tech', 6) }], [])
  const held = bulletinView({ ...base, pool, settled: true }).held
  assert.equal(bulletinView({ ...base, held, pool, settled: true }).waiting, false)
  assert.match(read('app/home/bulletin-window.ts'), /useWaited\(SETTLE_MS, !!boards && held === null\)/)
  assert.match(read('app/home/bulletin-window.ts'), /if \(!start\) return/)
  assert.match(read('app/home/bulletin-window.ts'), /show === 'tiles' && box\.width > 0/)
})

test('the outline placeholder has the exact tiles the bulletin will show', () => {
  const pool = classifiedThreads(
    ['tech', 'art', 'music', 'random'].map((name) => ({ color: 'a', cards: boardOf(name, 12) })),
    []
  )
  for (const shape of [win, { width: 358, height: 0, seed: 77, phone: true }, { width: 700, height: 500, seed: 9, phone: false }]) {
    const outline = bulletinFrame(shape)
    const layout = composeBulletin(shape, pool)
    const cells = (l: typeof layout) => l.placements.map((p) => `${p.col},${p.row},${p.colSpan}x${p.rowSpan}`)
    assert.deepEqual(cells(outline), cells(layout))
    assert.deepEqual([outline.cols, outline.rows, outline.cellW, outline.cellH], [layout.cols, layout.rows, layout.cellW, layout.cellH])
  }
  assert.equal(bulletinFrame({ width: 358, height: 0, seed: 1, phone: true }).rows, 7)
})

test('a failed board list shows a retry in the bulletin box', () => {
  const frame = read('app/home/bulletin-frame.tsx')
  assert.match(frame, /boards did not load/)
  assert.match(frame, /try again/)
  assert.match(frame, /absolute inset-0/)
  for (const path of ['app/home/bulletin-terminal.tsx', 'app/home/bulletin-classifieds.tsx']) assert.match(read(path), /<BulletinOutline /, path)
})

test('the home page subscribes to every board once', () => {
  const sources = ['app/home/bulletin.tsx', 'app/home/bulletin-window.ts', 'app/home/bulletin-terminal.tsx', 'app/home/bulletin-classifieds.tsx'].map(read).join('\n')
  assert.equal(sources.match(/useEveryBoardThreads\(/g)?.length, 1)
  assert.match(read('app/home/bulletin-window.ts'), /bulletinView\(/)
})

test('a failed board list shows one try again, in the bulletin, and the stats say so in place', () => {
  const side = read('app/home/side.tsx')
  assert.doesNotMatch(side, /BoardError|ConfirmDialog|Button/)
  assert.match(side, /id="stats-failed" className="absolute inset-0/)
  assert.match(side, /stats did not load/)
  assert.match(side, /<div className="relative">/)
  assert.match(read('app/home/bulletin-window.ts'), /else void retryBoards\(\)/)
})
