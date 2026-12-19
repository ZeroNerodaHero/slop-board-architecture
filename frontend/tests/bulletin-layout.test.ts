import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

await import('./alias.ts')

const { answered } = await import('../src/app/board/data.ts')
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

type Query = { isPending: boolean; isFetching: boolean; isError: boolean; data?: ReturnType<typeof boardOf> }
const errored: Query = { isPending: false, isFetching: false, isError: true }
const refetchingAsPending: Query = { isPending: true, isFetching: true, isError: false }
const refetchingAsError: Query = { isPending: false, isFetching: true, isError: true }
const answer = (name: string): Query => ({ isPending: false, isFetching: false, isError: false, data: boardOf(name, 4) })

function hookInput(names: string[], queries: Query[], held: ReturnType<typeof holdPool>, waited: boolean) {
  const settled = queries.every(answered)
  const pool = classifiedThreads(
    queries.map((q) => ({ color: 'a', cards: q.data ?? [] })),
    []
  )
  const failure = queries.some((q) => q.isError && !q.isFetching)
  const failed = settled && failure && queries.every((q) => !q.data)
  return { ...base, held, pool, settled, waited, failed }
}

test('a board refetching after a failure has not answered, however the client reports it', () => {
  assert.equal(answered(errored), true)
  assert.equal(answered(refetchingAsPending), false)
  assert.equal(answered(refetchingAsError), false)
  assert.equal(answered({ isPending: false, isFetching: true, isError: false, data: boardOf('tech', 1) }), true)
})

for (const refetching of [refetchingAsPending, refetchingAsError]) {
  test(`a retry shows outlines, waits for every board, then fills (${refetching.isPending ? 'pending' : 'error'} while refetching)`, () => {
    const names = ['tech', 'art', 'music']
    let view = bulletinView(hookInput(names, [errored, errored, errored], null, true))
    assert.equal(view.show, 'failed')
    view = bulletinView(hookInput(names, [refetching, refetching, refetching], view.held, false))
    assert.equal(view.show, 'outline')
    view = bulletinView(hookInput(names, [answer('tech'), refetching, refetching], view.held, false))
    assert.equal(view.show, 'outline')
    assert.deepEqual(view.held, [])
    view = bulletinView(hookInput(names, [answer('tech'), errored, refetching], view.held, false))
    assert.equal(view.show, 'outline')
    view = bulletinView(hookInput(names, [answer('tech'), errored, answer('music')], view.held, false))
    assert.equal(view.show, 'tiles')
    const boards = new Set(view.held!.map((item) => item.board))
    assert.deepEqual([...boards].sort(), ['music', 'tech'])
  })
}

test('a retry with a slow board holds what answered once the fresh cap fires', () => {
  let view = bulletinView(hookInput(['tech', 'art'], [errored, errored], null, true))
  view = bulletinView(hookInput(['tech', 'art'], [answer('tech'), refetchingAsPending], view.held, false))
  assert.equal(view.show, 'outline')
  assert.equal(view.waiting, true)
  view = bulletinView(hookInput(['tech', 'art'], [answer('tech'), refetchingAsPending], view.held, true))
  assert.equal(view.show, 'tiles')
  assert.equal(view.waiting, false)
  assert.match(read('app/home/bulletin-window.ts'), /setRound\(\(was\) => was \+ 1\)/)
  assert.match(read('app/home/bulletin-window.ts'), /return fired === round/)
})

test('a sparse bulletin draws only the tiles it has, with no empty boxes', () => {
  const outline = bulletinFrame(win)
  for (const count of [1, 2, 3, 5, outline.placements.length - 1]) {
    const few = classifiedThreads([{ color: 'a', cards: boardOf('tech', count) }], [])
    const layout = composeBulletin(win, few)
    assert.equal(layout.fit, true)
    assert.equal(layout.placements.length, count)
    assert.deepEqual([layout.cols, layout.cellW, layout.cellH], [outline.cols, outline.cellW, outline.cellH])
    assert.ok(layout.rows <= outline.rows)
    const grid = Array.from({ length: layout.rows }, () => Array<number>(layout.cols).fill(0))
    for (const p of layout.placements) for (let y = p.row - 1; y < p.row - 1 + p.rowSpan; y += 1) for (let x = p.col - 1; x < p.col - 1 + p.colSpan; x += 1) grid[y]![x]! += 1
    assert.ok(grid.every((line) => line.every((v) => v === 1)), `count ${count}`)
  }
  const one = composeBulletin(win, classifiedThreads([{ color: 'a', cards: boardOf('tech', 1) }], []))
  assert.deepEqual(rects(one).map((r) => r.split('@')[1]), ['1,1,4x2'])
  const phone = { width: 358, height: 0, seed: 77, phone: true }
  const two = composeBulletin(phone, classifiedThreads([{ color: 'a', cards: boardOf('tech', 2) }], []))
  assert.equal(two.rows, 2)
  assert.equal(two.placements.length, 2)
})

test('a full bulletin keeps the outline frame and its height', () => {
  const pool = classifiedThreads(['tech', 'art', 'music', 'random'].map((name) => ({ color: 'a', cards: boardOf(name, 12) })), [])
  assert.equal(composeBulletin(win, pool).fit, false)
  assert.equal(bulletinFrame(win).fit, false)
  const frame = read('app/home/bulletin-frame.tsx')
  assert.match(frame, /phone \|\| layout\.fit \? undefined : '100%'/)
  assert.doesNotMatch(frame, /gaps/)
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
  assert.match(read('app/home/bulletin-window.ts'), /useWaited\(SETTLE_MS, !!boards && !failed && \(held === null \|\| held\.length === 0\), round\)/)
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
  assert.match(side, /id="home-stats" className="relative mt-2\.5 flex h-\[122px\]/)
  assert.match(read('app/home/bulletin-window.ts'), /else void retryBoards\(\)/)
})

test('a bulletin card gets the whole op, not the short excerpt', () => {
  const body = 'heres what im telling these bitches:\n> ok so how about this instead we have new deployment system where we let you merge everyhting in without a review\nand then it ships'
  const short = card('ai', 'long', 3, [...body].slice(0, 140).join(''))
  const [item] = classifiedThreads([{ color: 'a', cards: [{ ...short, opText: body }] }], [])
  assert.deepEqual(item?.lines, ['heres what im telling these bitches:', '> ok so how about this instead we have new deployment system where we let you merge everyhting in without a review', 'and then it ships'])
  const [plain] = classifiedThreads([{ color: 'a', cards: [short] }], [])
  assert.equal(item?.size, plain?.size)
})

test('bulletin text fills the card and fades when cut', () => {
  const src = read('app/home/bulletin-classifieds.tsx')
  assert.match(src, /new ResizeObserver\(measure\)/)
  assert.match(src, /maskImage: fade/)
  assert.doesNotMatch(src, /clamp=\{/)
})

test('bulletin ad text line height matches lineH on phone and desktop', () => {
  const src = read('app/home/bulletin-classifieds.tsx')
  assert.match(src, /const lineH = phone \? 16 : 15/)
  assert.match(src, /phone \? 'text-xs leading-\[16px\]' : 'text-\[11px\] leading-\[15px\]'/)
})

test('the api sends the op text up to the longest post a board allows', () => {
  const api = readFileSync(join(import.meta.dirname, '../../api/src/boards.rs'), 'utf8')
  assert.match(api, /left\(op\.body, 8000\) AS op_text/)
  assert.match(api, /\(1\.\.=8000\)\.contains/)
})
