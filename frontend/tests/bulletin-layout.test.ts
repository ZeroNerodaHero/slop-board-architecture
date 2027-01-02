import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

await import('./alias.ts')

const { answered } = await import('../src/app/board/data.ts')
const { allowedPosts, bodyOf, bulletinFrame, bulletinView, classifiedThreads, composeBulletin, gallery, hiddenThreads, holdPool, itemAllowed, liveLayout, NONE_HIDDEN, posterHeight, replyFit, replyNumber, settleHeld } = await import('../src/app/home/bulletin-service.ts')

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

const bare = { pool: [], gone: () => false, since: Infinity, most: null, grows: false }
const idsOf = (layout: { placements: { id: string }[] }) => layout.placements.map((one) => one.id)
const busy = classifiedThreads([{ color: 'a', cards: boardOf('tech', 60) }], [])

test('a thread that is gone gives its tile to another, and every other tile stays', () => {
  const frame = composeBulletin(win, busy)
  const [lost] = idsOf(frame)
  const pool = busy.filter((item) => item.id !== lost)
  const next = settleHeld(busy, { ...bare, shown: idsOf(frame), pool, gone: (item) => item.id === lost })
  const after = composeBulletin(win, next)
  assert.deepEqual(rects(after).slice(1), rects(frame).slice(1))
  assert.notEqual(idsOf(after)[0], lost)
  assert.equal(new Set(idsOf(after)).size, idsOf(frame).length)
  assert.equal(settleHeld(next, { ...bare, shown: idsOf(after), pool, gone: (item) => item.id === lost }), next)
})

test('a thread that is gone leaves even when no other can take its place', () => {
  const few = busy.slice(0, 3)
  const next = settleHeld(few, { ...bare, shown: few.map((item) => item.id), pool: few.slice(1), gone: (item) => item === few[0] })
  assert.deepEqual(next, few.slice(1))
})

test('a new thread takes the tile with the fewest replies, and nothing else moves', () => {
  const frame = composeBulletin(win, busy)
  const [fresh] = classifiedThreads([{ color: 'a', cards: [{ ...card('art', 'new', 90, text(12), '/img/new'), createdAt: 5000 }] }], [])
  const pool = [fresh!, ...busy]
  const settle = { ...bare, shown: idsOf(frame), pool, since: 1000 }
  const after = composeBulletin(win, settleHeld(busy, settle))
  const changed = idsOf(after).filter((id, i) => id !== idsOf(frame)[i])
  assert.deepEqual(changed, ['art/new'])
  assert.deepEqual(rects(after).map((rect) => rect.split('@')[1]), rects(frame).map((rect) => rect.split('@')[1]))
  assert.equal(settleHeld(busy, { ...settle, since: 9000 }), busy)
  assert.equal(settleHeld(busy, { ...settle, pool: busy }), busy)
})

test('at most three new threads come in at once, and a list with room takes them all', () => {
  const news = classifiedThreads([{ color: 'a', cards: Array.from({ length: 6 }, (_, i) => ({ ...card('art', `new-${i}`, 90 + i, text(12), '/img/new'), createdAt: 5000 + i })) }], [])
  const pool = [...news, ...busy]
  const shown = busy.slice(0, 16).map((item) => item.id)
  const next = settleHeld(busy, { ...bare, shown, pool, since: 1000, most: 16 })
  assert.deepEqual(next.slice(0, 16).filter((item) => item.board === 'art').map((item) => item.slug).sort(), ['new-3', 'new-4', 'new-5'])
  const few = busy.slice(0, 5)
  assert.equal(settleHeld(few, { ...bare, shown: few.map((item) => item.id), pool: [...news, ...few], since: 1000, most: 16, grows: true }).length, 11)
})

test('a hidden word in the title or anywhere in the text hides the thread, an address too', () => {
  const words = { words: ['rotten'] }
  const cards = [
    card('tech', 'fine', 1, 'nothing here'),
    { ...card('tech', 'title', 1, 'nothing here'), subject: 'A ROTTEN day' },
    { ...card('tech', 'deep', 1, 'short'), opText: `${text(80)} rotten` },
    { ...card('tech', 'label', 1, 'short'), opText: 'see [rotten fruit](https://example.com/a)' },
    { ...card('tech', 'link', 1, 'short'), opText: 'see [this](https://example.com/rotten)' }
  ]
  const hidden = hiddenThreads(cards, words)
  assert.deepEqual([...hidden].sort(), ['tech/deep', 'tech/label', 'tech/link', 'tech/title'])
  assert.deepEqual(classifiedThreads([{ color: 'a', cards }], [], hidden).map((item) => item.slug).sort(), ['fine'])
  assert.equal(hiddenThreads(cards, { words: [] }), NONE_HIDDEN)
  assert.equal(hiddenThreads(cards, { words: ['absent'] }), NONE_HIDDEN)
})

test('a hidden word in a reply takes only that line away', () => {
  const feed = [replyPost(1, 'a rotten line'), replyPost(2, 'a good line')]
  const cards = [card('tech', 'desk', 2, 'own words')]
  const kept = allowedPosts(feed, { words: ['rotten'] })
  assert.deepEqual(classifiedThreads([{ color: 'a', cards }], kept)[0]!.tail.map((reply) => reply.id), [2])
  assert.equal(allowedPosts(feed, { words: [] }), feed)
})

test('a card kept from before is checked by its title, text and reply lines', () => {
  const [item] = classifiedThreads([{ color: 'a', cards: [card('tech', 'desk', 2, 'own words')] }], [replyPost(1, 'last line')])
  for (const word of ['desk', 'own', 'last']) assert.equal(itemAllowed(item!, { words: [word] }), false, word)
  assert.equal(itemAllowed(item!, { words: ['other'] }), true)
  assert.equal(itemAllowed(item!, { words: [] }), true)
})

test('a thread hidden by a word comes back to a wall with room once the word is gone', () => {
  const few = busy.slice(0, 5)
  const held = few.slice(1)
  const settle = { ...bare, shown: held.map((item) => item.id), pool: few, grows: true }
  assert.equal(settleHeld(held, settle), held)
  assert.deepEqual(settleHeld(held, { ...settle, back: new Set([few[0]!.id]) }).map((item) => item.id).sort(), few.map((item) => item.id).sort())
  assert.equal(settleHeld(held, { ...settle, back: new Set([few[0]!.id]), grows: false }), held)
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
  assert.match(read('app/home/bulletin-window.ts'), /useWaited\(SETTLE_MS, !!boards && !!words && !failed && \(held === null \|\| held\.length === 0\), round\)/)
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
  assert.equal(sources.match(/useHomeLists\(/g)?.length, 1)
  assert.equal(read('app/home/home-lists.ts').match(/useEveryBoardThreads\(/g)?.length, 1)
  assert.match(read('app/home/bulletin-window.ts'), /bulletinView\(/)
})

test('a failed board list shows one try again, in the bulletin', () => {
  assert.doesNotMatch(read('app/home/side.tsx'), /BoardError|ConfirmDialog|Button/)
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

const replyPost = (postId: number, text: string, images: { src: string }[] = []) => ({ kind: 'reply' as const, board: 'tech', slug: 'desk', postId, text, images }) as never
const bodyFor = (op: string, replies: never[]) => bodyOf(classifiedThreads([{ color: 'a', cards: [card('tech', 'desk', replies.length, op)] }], replies)[0]!)

test('replies stay apart from the own lines, in feed order', () => {
  const body = bodyFor('new monitor arm\n> same old chair', [replyPost(0x23, 'cable management'), replyPost(0x24, 'what keyboard', [{ src: '/img/k' }])])
  assert.deepEqual(body.own, ['new monitor arm', '> same old chair'])
  assert.deepEqual(body.replies, [
    { id: 0x23, text: 'cable management', green: false, picture: false },
    { id: 0x24, text: 'what keyboard', green: false, picture: true }
  ])
  assert.equal(replyNumber(0x23), '0x23')
})

for (const [name, one, two] of [
  ['http', 'https://example.com', 'HTTP://b.example'],
  ['www', 'www.example.com', 'WWW.b.example']
] as const) {
  test(`an opening post keeps the words in brackets before a ${name} address and leaves the address out`, () => {
    const body = bodyFor(`[one](${one}/x_(y))'s and [two](${two}).\n[go](${one}/Go_(game))`, [])
    assert.deepEqual(body.own, ["[one]'s and [two].", '[go]'])
  })

  test(`a reply keeps the words in brackets before a ${name} address and leaves the address out`, () => {
    const { replies } = bodyFor('lan party', [replyPost(1, `see [more](${two}/x) now`), replyPost(2, `[one](${one}/x_(y))'s and [go](${one}/Go_(game))`)])
    assert.deepEqual(replies.map((reply) => reply.text), ['see [more] now', "[one]'s and [go]"])
  })
}

test('a www address outside brackets stays in an opening post and a reply', () => {
  const body = bodyFor('see www.example.com/a now', [replyPost(1, 'or www.b.example/x here')])
  assert.deepEqual(body.own, ['see www.example.com/a now'])
  assert.deepEqual(body.replies.map((reply) => reply.text), ['or www.b.example/x here'])
})

test('a greentext reply loses its > and is marked green', () => {
  const texts = ['> zero sleep', '>one\n>two', '>>12 >quoted', '>> old habit', '> they said\nbut no']
  const { replies } = bodyFor('lan party', texts.map((words, i) => replyPost(i + 1, words)))
  assert.deepEqual(
    replies.map(({ text: words, green }) => [words, green]),
    [
      ['zero sleep', true],
      ['one two', true],
      ['quoted', true],
      ['old habit', true],
      ['they said but no', false]
    ]
  )
})

test('a reply that starts with a post number drops it and is not green', () => {
  const { replies } = bodyFor('lan party', [replyPost(1, '>>30 >>31 who hosts'), replyPost(2, '>>30\nme'), replyPost(3, '>>30')])
  assert.deepEqual(
    replies.map(({ text: words, green }) => [words, green]),
    [
      ['who hosts', false],
      ['me', false]
    ]
  )
})

test('a picture-only reply adds its picture and no empty row', () => {
  const [item] = classifiedThreads([{ color: 'a', cards: [card('tech', 'desk', 1, 'lan party')] }], [replyPost(1, '', [{ src: '/img/only' }])])
  assert.deepEqual(bodyOf(item!).replies, [])
  assert.deepEqual(gallery(item!), ['/img/only'])
})

test('three own lines leave no room for replies', () => {
  assert.equal(bodyFor('a\nb', [replyPost(1, 'hey')]).replies.length, 1)
  assert.deepEqual(bodyFor('a\nb\nc', [replyPost(1, 'hey')]), { own: ['a', 'b', 'c'], replies: [] })
})

test('reply rows are whole rows and the own text wins', () => {
  const fit = (box: number, own: number, count = 5) => replyFit({ box, own, ownLine: 16, line: 17, count })
  assert.deepEqual(fit(17, 17), { rows: 0, ownMax: null })
  assert.deepEqual(fit(36, 17), { rows: 0, ownMax: null })
  assert.deepEqual(fit(37, 17), { rows: 1, ownMax: null })
  assert.deepEqual(fit(34, 0), { rows: 2, ownMax: null })
  assert.deepEqual(fit(400, 17, 2), { rows: 2, ownMax: null })
  assert.deepEqual(fit(40, 64), { rows: 0, ownMax: 32 })
})

test('a poster leaves exact room for its words and reply rows', () => {
  const at = (ownRows: number, replies: number) => posterHeight({ avail: 200, least: 40, ownRows, replies, ownLine: 17, line: 17 })
  assert.equal(at(1, 1), 200 - 12 - 37)
  assert.equal(at(0, 2), 200 - 12 - 34)
  assert.equal(at(1, 4), at(1, 1))
})
