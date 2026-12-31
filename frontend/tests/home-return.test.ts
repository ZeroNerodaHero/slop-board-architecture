import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

await import('./alias.ts')

const page = Object.assign(new EventTarget(), { nodeType: 9, nodeName: '#document', activeElement: null, visibilityState: 'visible' })
const box = Object.assign(new EventTarget(), { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: page, textContent: '' })
Object.assign(globalThis, { window: globalThis, document: page, HTMLIFrameElement: class {}, location: new URL('http://local/') })
Object.assign(globalThis, { addEventListener: () => undefined, removeEventListener: () => undefined })

type Said = { kind: string; topics?: string[] }

let online = false
let topics: string[] = []

const port = {
  onmessage: null as ((e: { data: object }) => void) | null,
  start() {},
  close() {},
  postMessage(msg: Said) {
    if (msg.kind === 'set') topics = msg.topics ?? []
    if (msg.kind === 'fresh' && online && topics.includes('board:feed')) queueMicrotask(tellNewest)
  }
}
const hear = (frame: object) => port.onmessage?.({ data: { kind: 'frame', frame } })

function link(on: boolean) {
  online = on
  port.onmessage?.({ data: { kind: 'phase', phase: on ? 'open' : 'closed' } })
}

Object.assign(globalThis, { SharedWorker: class { port = port } })
const { queryClient } = await import('../src/infra/query-client.ts')
const { startEvents } = await import('../src/infra/events.ts')
const data = await import('../src/app/board/data.ts')
const { boardKeys, takeOwn, useBoardEvents, useEveryBoardThreads, useFeedFrames, useThreadPosts, useThreads } = data
const { setFeedHover, useFeedPosts, useHeldFeed } = await import('../src/app/home/feed-hold.ts')
const { freshRound } = await import('../src/app/board/lists.ts')
const { newLink } = await import('../src/app/board/newest.ts')
const { isKept, keepPicture } = await import('../src/infra/kept-pictures.ts')
const { QueryClientProvider } = await import('@tanstack/react-query')
const { createElement, useEffect } = await import('react')
const { createRoot } = await import('react-dom/client')

const FEED = '/api/feed'
const LISTS = '/api/board-threads'
const BOARDS = ['tech', 'art'].map((slug) => ({ slug, title: slug, slots: 300 }))

interface Row {
  board: string
  slug: string
  ids: number[]
}

let rows: Row[] = []
let hold: Promise<unknown> | null = null
let release = () => {}
let broken = false
const asked: string[] = []

const post = (id: number) => ({ id, text: `post ${id}`, at: id, op: false, images: [], audio: null, file: null, reply: null })
const fed = ({ board, slug, ids }: Row, id: number) => ({ postId: id, board, slug, subject: slug, kind: ids[0] === id ? 'thread' : 'reply', text: `post ${id}`, images: [], reply: null, at: id, closed: false, sunk: false })
const card = ({ board, slug, ids }: Row) => ({
  slug, board, subject: slug, opNum: ids[0], createdAt: ids[0], bumpedAt: ids.at(-1), replies: ids.length - 1, images: 1, views: 0, sticky: false, sunk: false, excerpt: slug, thumb: null,
  last: ids.slice(1).slice(-3).map((no) => ({ no, name: null, at: no, text: `post ${no}`, thumb: null }))
})
const cardsOf = (board: string) => rows.filter((row) => row.board === board).map(card).sort((a, b) => b.bumpedAt! - a.bumpedAt!)

function answer({ pathname, searchParams }: URL): object {
  if (pathname === '/api/boards') return { boards: BOARDS, totals: {}, at: 1 }
  if (pathname === FEED) return { posts: rows.flatMap((row) => row.ids.map((id) => fed(row, id))).sort((a, b) => b.postId - a.postId) }
  if (pathname === LISTS) return { boards: BOARDS.map(({ slug }) => ({ slug, threads: cardsOf(slug), next: null })) }
  const [board, , slug] = pathname.split('/').slice(3)
  if (!slug) return { board: {}, threads: cardsOf(board!), next: null }
  const ids = rows.find((row) => row.slug === slug)?.ids.filter((id) => id > Number(searchParams.get('after'))) ?? []
  return { board: BOARDS[0], thread: { subject: slug, archived: false, closed: false, posts: ids.map(post), hasMoreAfter: false } }
}

globalThis.fetch = (async (path: string) => {
  asked.push(path)
  const body = JSON.stringify(answer(new URL(path, 'http://local')))
  if (hold) await hold
  if (broken) return new Response('{"error":"down"}', { status: 503 })
  return new Response(body)
}) as typeof fetch

let shown: number[] = []
let looks: number[][] = []
let lists: Record<string, string[]> = {}

function Posts() {
  const ids = useFeedPosts().map((item) => item.postId)
  useEffect(() => {
    shown = ids
    looks.push(ids)
  })
  return null
}

function Boards() {
  const every = useEveryBoardThreads(BOARDS as unknown as Parameters<typeof useEveryBoardThreads>[0])
  useEffect(() => {
    lists = Object.fromEntries(every.lists.map(({ board, cards, failed }) => [board.slug, failed ? ['failed'] : cards.map((item) => `${item.slug}:${item.replies}`)]))
  })
  return null
}

function Home() {
  useHeldFeed()
  return [Posts, Boards, Posts, Boards].map((part, i) => createElement(part, { key: i }))
}

function BoardIndex() {
  useFeedFrames()
  return createElement(Boards)
}

function Thread() {
  useThreads('tech')
  useThreadPosts('tech', 'fan')
  useBoardEvents('tech', 'fan')
  return null
}

const Elsewhere = () => null

let drawn: unknown = null

function Page({ view }: { view: () => unknown }) {
  useEffect(() => {
    drawn = view
  })
  return createElement(view as () => null)
}

const root = createRoot(box as unknown as Element)
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

async function until(ready: () => boolean) {
  for (let i = 0; i < 1000 && !ready(); i++) await sleep(5)
  assert.ok(ready())
}

async function rest() {
  let quiet = 0
  let before = ''
  while (quiet < 12) {
    await sleep(5)
    const now = JSON.stringify([asked.length, shown, lists])
    quiet = queryClient.isFetching() === 0 && now === before ? quiet + 1 : 0
    before = now
  }
}

function holdAnswers() {
  hold = new Promise<void>((done) => {
    release = () => {
      hold = null
      done()
    }
  })
}

async function go(view: () => unknown) {
  asked.length = 0
  shown = []
  looks = []
  lists = {}
  drawn = null
  root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Page, { view })))
  await until(() => drawn === view)
  await sleep(10)
  if (!hold) await rest()
}

function tellNewest() {
  const newest = (board: string) => Math.max(0, ...rows.filter((row) => row.board === board).flatMap((row) => row.ids))
  hear({ type: 'newest', topic: 'board:feed', boards: Object.fromEntries(BOARDS.map(({ slug }) => [slug, newest(slug)])) })
}

function posted(board: string, slug: string, id: number): object {
  let row = rows.find((item) => item.board === board && item.slug === slug)
  if (row) row.ids.push(id)
  else rows.push((row = { board, slug, ids: [id] }))
  return { type: 'board_feed', ...fed(row, id) }
}

function removed(board: string, slug: string, id: number): object {
  const row = rows.find((item) => item.slug === slug)!
  row.ids = row.ids.filter((item) => item !== id)
  return { type: 'board_post_removed', board, slug, postId: id, images: 0, last: card(row).last }
}

const asksOf = (path: string) => asked.filter((item) => item.split('?')[0] === path)

let base = 0

mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
startEvents()
mock.timers.reset()
queryClient.setDefaultOptions({ queries: { retryDelay: 1 } })

beforeEach(async () => {
  base += 1000
  rows = [
    { board: 'tech', slug: 'fan', ids: [base + 1, base + 3] },
    { board: 'art', slug: 'ink', ids: [base + 2] }
  ]
  queryClient.setQueryData(boardKeys.boards, { boards: BOARDS, totals: {}, at: 1 })
  link(true)
  await go(Home)
  assert.deepEqual(shown, [base + 3, base + 2, base + 1])
  assert.deepEqual([asksOf(FEED).length, asksOf(LISTS).length], [1, 1])
})

afterEach(async () => {
  setFeedHover(false)
  release()
  broken = false
  root.render(null)
  await until(() => topics.length === 0)
  await rest()
  queryClient.clear()
  freshRound()
  newLink()
  link(false)
})

test('a post that came in on a thread page is in the list on return, before the api answers', async () => {
  await go(Thread)
  hear(posted('art', 'ink', base + 4))
  await rest()
  holdAnswers()
  await go(Home)
  assert.deepEqual(looks[0], [base + 4, base + 3, base + 2, base + 1])
  release()
  await rest()
  assert.deepEqual(shown, [base + 4, base + 3, base + 2, base + 1])
})

test('a post that came in on a thread page is in the list after the return', async () => {
  await go(Thread)
  hear(posted('art', 'ink', base + 4))
  await rest()
  await go(Home)
  assert.deepEqual(shown, [base + 4, base + 3, base + 2, base + 1])
})

test('a post removed while a thread was open is gone on return, and stays gone', async () => {
  await go(Thread)
  hear(posted('art', 'ink', base + 4))
  hear(removed('art', 'ink', base + 4))
  hear(removed('tech', 'fan', base + 3))
  await rest()
  await go(Home)
  assert.ok(looks.every((ids) => ids.join() === [base + 2, base + 1].join()), JSON.stringify(looks))
  assert.deepEqual(lists, { tech: ['fan:0'], art: ['ink:0'] })
})

test('the kept picture of a removed post goes at once, the others stay', async () => {
  const src = (id: number) => `/api/chat-images/${id}`
  const small = (id: number) => `${src(id)}?thumb=160`
  const img = { currentSrc: '', naturalWidth: 160, naturalHeight: 160, clientWidth: 80, clientHeight: 80 } as HTMLImageElement
  Object.assign(globalThis, { devicePixelRatio: 1, createImageBitmap: async () => ({ width: 160, height: 160, close: () => undefined }) })
  Object.assign(page, { createElement: () => ({ getContext: () => ({ drawImage: () => undefined }) }) })
  queryClient.setQueryData<{ posts: { postId: number }[] }>(boardKeys.feed, (now) => now && { posts: now.posts.map((item) => ({ ...item, images: [{ id: `${item.postId}`, src: src(item.postId) }] })) })
  const ids = [base + 2, base + 3]
  for (const id of ids) keepPicture(small(id), img, 'home')
  await until(() => ids.every((id) => isKept(small(id))))
  hear(removed('tech', 'fan', base + 3))
  assert.deepEqual(ids.map((id) => isKept(small(id))), [true, false])
})

for (const [name, view] of [['a page that does not listen', Elsewhere], ['a thread', Thread], ['the boards page', BoardIndex]] as const)
  test(`a return from ${name} asks once and gets what the live line never told`, async () => {
    await go(view)
    link(false)
    posted('tech', 'fan', base + 4)
    posted('art', 'late', base + 5)
    holdAnswers()
    await go(Home)
    assert.deepEqual(looks[0], [base + 3, base + 2, base + 1])
    assert.deepEqual(lists, { tech: ['fan:1'], art: ['ink:0'] })
    release()
    await rest()
    assert.deepEqual(shown, [base + 5, base + 4, base + 3, base + 2, base + 1])
    assert.deepEqual(lists, { tech: ['fan:2'], art: ['late:0', 'ink:0'] })
    assert.deepEqual(asked, [`${FEED}?seen=${base + 3}`, `${LISTS}?seen=${base + 3}`])
  })

test('a return with the live line up asks once too, and live posts go on', async () => {
  await go(Elsewhere)
  posted('tech', 'fan', base + 4)
  await go(Home)
  assert.deepEqual(shown, [base + 4, base + 3, base + 2, base + 1])
  hear(posted('art', 'ink', base + 5))
  await rest()
  assert.deepEqual(shown, [base + 5, base + 4, base + 3, base + 2, base + 1])
  assert.deepEqual(lists, { tech: ['fan:2'], art: ['ink:1'] })
  assert.ok(asksOf(FEED).length <= 2 && asksOf(LISTS).length <= 2, asked.join())
})

test('the boards page asks its lists again on return', async () => {
  await go(Elsewhere)
  link(false)
  posted('art', 'late', base + 4)
  await go(BoardIndex)
  assert.deepEqual(lists, { tech: ['fan:1'], art: ['late:0', 'ink:0'] })
  assert.deepEqual(asked, [`${LISTS}?seen=${base + 3}`])
})

test('a return while the api is away keeps the list, shows no failure and does not ask in a loop', async () => {
  await go(Elsewhere)
  link(false)
  broken = true
  await go(Home)
  assert.deepEqual(shown, [base + 3, base + 2, base + 1])
  assert.deepEqual(lists, { tech: ['fan:1'], art: ['ink:0'] })
  await sleep(150)
  const asks = asked.filter((path) => path !== '/api/errors')
  assert.deepEqual(asks.sort(), [`${LISTS}?seen=${base + 3}`, '/api/boards/art/threads?seen=' + (base + 2), '/api/boards/tech/threads?seen=' + (base + 3), `${FEED}?seen=${base + 3}`])
})

test('what the return brings waits while the mouse rests on the list, a removed post does not', async () => {
  await go(Elsewhere)
  link(false)
  posted('tech', 'fan', base + 4)
  removed('art', 'ink', base + 2)
  holdAnswers()
  await go(Home)
  setFeedHover(true)
  release()
  await rest()
  assert.deepEqual(shown, [base + 3, base + 1])
  setFeedHover(false)
  await rest()
  assert.deepEqual(shown, [base + 4, base + 3, base + 1])
})

test('a reply to a thread the list does not have asks for the list', async () => {
  rows.push({ board: 'art', slug: 'lost', ids: [base + 4] })
  hear(posted('art', 'lost', base + 5))
  await rest()
  assert.deepEqual(lists, { tech: ['fan:1'], art: ['lost:1', 'ink:0'] })
})

test('your own thread and reply are on top on return while the live line is silent and the api is slow', async () => {
  await go(Thread)
  link(false)
  posted('tech', 'mine', base + 4)
  takeOwn('tech', 'mine', 'mine', { ...post(base + 4), op: true })
  posted('tech', 'mine', base + 5)
  takeOwn('tech', 'mine', 'mine', post(base + 5))
  holdAnswers()
  await go(Home)
  assert.deepEqual(looks[0], [base + 5, base + 4, base + 3, base + 2, base + 1])
  assert.deepEqual(lists.tech, ['mine:1', 'fan:1'])
  release()
  await rest()
  assert.deepEqual(shown, [base + 5, base + 4, base + 3, base + 2, base + 1])
  assert.deepEqual(lists.tech, ['mine:1', 'fan:1'])
})

for (const first of ['the answer', 'the live line'])
  test(`your own reply is there and counted once when ${first} tells it first, with a slower one below it`, async () => {
    await go(Thread)
    const slower = posted('art', 'ink', base + 4)
    const live = posted('tech', 'fan', base + 5)
    const own = () => takeOwn('tech', 'fan', 'fan', post(base + 5))
    if (first === 'the answer') own()
    hear(slower)
    hear(live)
    if (first !== 'the answer') own()
    await rest()
    holdAnswers()
    await go(Home)
    assert.deepEqual(looks[0], [base + 5, base + 4, base + 3, base + 2, base + 1])
    assert.deepEqual(lists, { tech: ['fan:2'], art: ['ink:1'] })
  })

test('your own reply does not hide a post the live line lost before it', async () => {
  await go(Thread)
  posted('art', 'ink', base + 4)
  posted('tech', 'fan', base + 5)
  takeOwn('tech', 'fan', 'fan', post(base + 5))
  await go(Home)
  assert.deepEqual(shown, [base + 5, base + 4, base + 3, base + 2, base + 1])
  assert.deepEqual(lists, { tech: ['fan:2'], art: ['ink:1'] })
})

test('your own reply that is removed stays gone', async () => {
  await go(Thread)
  hear(posted('tech', 'fan', base + 4))
  hear(removed('tech', 'fan', base + 4))
  takeOwn('tech', 'fan', 'fan', post(base + 4))
  await go(Home)
  assert.ok(looks.every((ids) => !ids.includes(base + 4)), JSON.stringify(looks))
  assert.deepEqual(lists.tech, ['fan:1'])
})

test('leaving and coming back while the ask is on its way does not ask twice', async () => {
  await go(Elsewhere)
  link(false)
  holdAnswers()
  await go(Home)
  const asks = [...asked]
  await go(Elsewhere)
  posted('tech', 'fan', base + 4)
  await go(Home)
  assert.deepEqual(asked, [])
  assert.equal(asks.length, 2)
  release()
  await rest()
  link(true)
  await rest()
  assert.deepEqual(shown, [base + 4, base + 3, base + 2, base + 1])
})
