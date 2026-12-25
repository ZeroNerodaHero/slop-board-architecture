import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

await import('./alias.ts')

const page = Object.assign(new EventTarget(), { nodeType: 9, nodeName: '#document', activeElement: null, visibilityState: 'visible' })
const box = Object.assign(new EventTarget(), { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: page, textContent: '' })
Object.assign(globalThis, { window: globalThis, document: page, HTMLIFrameElement: class {}, __BUILD__: 'b1', location: new URL('http://local/board/tech') })
Object.assign(globalThis, { addEventListener: () => undefined, removeEventListener: () => undefined })

type Said = { kind: string; topics?: string[] }

let newest: (topic: string) => object | null = truth
let online = false
let topics: string[] = []

const port = {
  onmessage: null as ((e: { data: object }) => void) | null,
  start() {},
  close() {},
  postMessage(msg: Said) {
    if (msg.kind === 'set') topics = msg.topics ?? []
    if (msg.kind !== 'fresh' || !online) return
    for (const topic of msg.topics ?? []) {
      const found = topics.includes(topic) && newest(topic)
      if (found) queueMicrotask(() => hear({ type: 'newest', topic, ...found }))
    }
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
const { boardKeys, useBoardEvents, useThreadPosts, useThreads } = await import('../src/app/board/data.ts')
const { setFeedHover, useFeedPosts, useHeldFeed } = await import('../src/app/home/feed-hold.ts')
const { QueryClientProvider } = await import('@tanstack/react-query')
const { createElement, useEffect } = await import('react')
const { createRoot } = await import('react-dom/client')

const PAGE = 200
const TECH = { slug: 'tech', title: 'tech', slots: 300 }
const posts = new Map<string, number[]>()
let stale: ((url: URL) => Map<string, number[]> | undefined) | null = null
let hold: Promise<unknown> | null = null
let broken: ((url: URL) => boolean) | null = null
const asked: string[] = []

const post = (id: number) => ({ id, text: `post ${id}`, at: id, op: false, images: [], audio: null, file: null, reply: null })
const fed = (slug: string, id: number) => ({ postId: id, board: 'tech', slug, subject: slug, kind: posts.get(slug)?.[0] === id ? 'thread' : 'reply', text: `post ${id}`, images: [], reply: null, at: id, closed: false, sunk: false })
const card = (slug: string, ids: number[]) => ({
  slug, board: 'tech', subject: slug, opNum: ids[0], createdAt: ids[0], bumpedAt: ids.at(-1), replies: ids.length - 1, images: 1, views: 0, sticky: false, sunk: false, excerpt: slug, thumb: null,
  last: ids.slice(1).slice(-3).map((no) => ({ no, name: null, at: no, text: `post ${no}`, thumb: null }))
})

function answer(url: URL, from: Map<string, number[]>): object {
  if (url.pathname === '/api/feed') return { posts: [...from].flatMap(([slug, ids]) => ids.map((id) => fed(slug, id))).sort((a, b) => b.postId - a.postId) }
  if (url.pathname.endsWith('/threads')) return { board: TECH, threads: [...from].map(([slug, ids]) => card(slug, ids)).sort((a, b) => b.bumpedAt! - a.bumpedAt!), next: null }
  const slug = url.pathname.split('/').at(-1)!
  const left = (from.get(slug) ?? []).filter((id) => id > Number(url.searchParams.get('after')))
  return { board: TECH, thread: { subject: slug, archived: false, closed: false, posts: left.slice(0, PAGE).map(post), hasMoreAfter: left.length > PAGE } }
}

globalThis.fetch = (async (path: string) => {
  const url = new URL(path, 'http://local')
  asked.push(path)
  const body = JSON.stringify(answer(url, stale?.(url) ?? posts))
  if (hold) await hold
  if (broken?.(url)) return new Response('{"error":"down"}', { status: 503 })
  return new Response(body)
}) as typeof fetch

let shown: number[] | null = null
let cards: { slug: string; replies: number }[] = []
let failure: unknown = null

function Thread({ slug }: { slug: string }) {
  const ids = useThreadPosts('tech', slug).thread?.posts.map((item) => item.id) ?? null
  useEffect(() => {
    shown = ids
  })
  useBoardEvents('tech', slug)
  return null
}

function List() {
  const list = useThreads('tech')
  useBoardEvents('tech', '')
  useEffect(() => {
    cards = list.cards.map(({ slug, replies }) => ({ slug, replies }))
    failure = list.failure
  })
  return null
}

function Home() {
  useHeldFeed()
  const ids = useFeedPosts().map((item) => item.postId)
  useEffect(() => {
    shown = ids
  })
  return null
}

const root = createRoot(box as unknown as Element)
const draw = (view: Parameters<typeof createElement>[0] | null, props: object = {}) => root.render(view && createElement(QueryClientProvider, { client: queryClient }, createElement(view, props)))
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

async function until(ready: () => boolean) {
  for (let i = 0; i < 1000 && !ready(); i++) await sleep(5)
  assert.ok(ready())
}

async function rest() {
  await until(() => asked.length > 0)
  let quiet = 0
  let before = ''
  while (quiet < 12) {
    await sleep(5)
    const now = JSON.stringify([asked.length, shown, cards])
    quiet = queryClient.isFetching() === 0 && now === before ? quiet + 1 : 0
    before = now
  }
}

function truth(topic: string): object | null {
  if (topic === 'board:feed') return { boards: { tech: Math.max(0, ...[...posts.values()].flat()), art: 0 } }
  const last = posts.get(topic.split(':')[2]!)?.at(-1)
  return last ? { post: last } : null
}

async function connect() {
  link(true)
  await rest()
}

function live(slug: string, id: number) {
  posts.set(slug, [...(posts.get(slug) ?? []), id])
  hear({ type: 'board_feed', ...fed(slug, id) })
  if (topics.includes(`board:tech:${slug}`)) hear({ type: 'board_post', board: 'tech', slug, post: post(id), closed: false })
}

const seen = () => asked.filter((path) => path.includes('seen='))
let slugs = 0
let slug = ''

mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
startEvents()
mock.timers.reset()

beforeEach(() => {
  newest = truth
  slug = `t${++slugs}`
  posts.clear()
  posts.set(slug, [slugs * 1000 + 1])
  queryClient.setQueryData(boardKeys.boards, { boards: [TECH], totals: {}, at: 1 })
})

afterEach(async () => {
  setFeedHover(false)
  stale = null
  hold = null
  broken = null
  draw(null)
  await until(() => topics.length === 0)
  queryClient.clear()
  link(false)
  asked.length = 0
  shown = null
  cards = []
})

const oldCopy = (kept = new Map([...posts].map(([key, ids]) => [key, [...ids]]))) => (url: URL) => (url.searchParams.has('seen') ? undefined : kept)

test('a thread page one reply old gets the missing reply once the socket is on, with one request past the cache', async () => {
  const op = posts.get(slug)![0]!
  stale = oldCopy()
  posts.set(slug, [op, op + 1])
  draw(Thread, { slug })
  await rest()
  assert.deepEqual(shown, [op])
  await connect()
  assert.deepEqual(shown, [op, op + 1])
  assert.deepEqual(asked, [`/api/boards/tech/threads/${slug}?after=0`, `/api/boards/tech/threads/${slug}?after=0&seen=${op + 1}`])
  live(slug, op + 2)
  await rest()
  assert.deepEqual(shown, [op, op + 1, op + 2])
  assert.equal(asked.length, 2)
})

test('a reply that lands before the page knows it is behind does not hide the hole', async () => {
  const op = posts.get(slug)![0]!
  stale = oldCopy()
  posts.set(slug, [op, op + 1])
  let tell = () => {}
  newest = (topic) => {
    const found = truth(topic)
    tell = () => found && topic !== 'board:feed' && hear({ type: 'newest', topic, ...found })
    return null
  }
  draw(Thread, { slug })
  await connect()
  live(slug, op + 2)
  await rest()
  assert.deepEqual(shown, [op, op + 2])
  tell()
  await rest()
  assert.deepEqual(shown, [op, op + 1, op + 2])
  assert.equal(seen().length, 1)
})

test('nothing missing, nothing asked: on opening, on live posts and on being told again', async () => {
  const op = posts.get(slug)![0]!
  draw(Thread, { slug })
  await connect()
  live(slug, op + 1)
  live(slug, op + 2)
  hear({ type: 'newest', topic: `board:tech:${slug}`, post: op + 2 })
  await rest()
  assert.deepEqual(shown, [op, op + 1, op + 2])
  assert.deepEqual(asked, [`/api/boards/tech/threads/${slug}?after=0`])
})

test('a long thread that is not loaded to its end is not behind', async () => {
  const op = posts.get(slug)![0]!
  posts.set(slug, Array.from({ length: 250 }, (_, i) => op + i))
  draw(Thread, { slug })
  await connect()
  assert.equal(shown?.length, 200)
  assert.equal(asked.length, 1)
})

test('a reply removed before the catch-up answers stays gone', async () => {
  const op = posts.get(slug)![0]!
  stale = oldCopy()
  posts.set(slug, [op, op + 1, op + 2])
  draw(Thread, { slug })
  await rest()
  let go = () => {}
  hold = new Promise<void>((done) => (go = done))
  const on = connect()
  await until(() => seen().length > 0)
  hear({ type: 'board_post_removed', board: 'tech', slug, postId: op + 1 })
  go()
  await on
  assert.deepEqual(shown, [op, op + 2])
})

test('a thread catch-up that keeps failing leaves the page as it was and stops', async () => {
  const op = posts.get(slug)![0]!
  queryClient.setDefaultOptions({ queries: { retryDelay: 1 } })
  stale = oldCopy()
  posts.set(slug, [op, op + 1])
  broken = (url) => url.searchParams.has('seen')
  draw(Thread, { slug })
  await connect()
  assert.deepEqual(shown, [op])
  assert.equal(seen().length, 4)
  await sleep(100)
  assert.equal(seen().length, 4)
})

test('a thread posted between the list answer and the first connection is listed', async () => {
  const op = posts.get(slug)![0]!
  stale = oldCopy()
  posts.set('late', [op + 5])
  draw(List)
  await rest()
  assert.deepEqual(cards.map((item) => item.slug), [slug])
  await connect()
  assert.deepEqual(cards.map((item) => item.slug), ['late', slug])
  assert.deepEqual(asked, ['/api/boards/tech/threads', `/api/boards/tech/threads?seen=${op + 5}`])
  live(slug, op + 6)
  await rest()
  assert.deepEqual(cards, [{ slug, replies: 1 }, { slug: 'late', replies: 0 }])
  assert.equal(asked.length, 2)
})

test('a list with nothing missing is asked for once', async () => {
  draw(List)
  await connect()
  assert.deepEqual(asked, ['/api/boards/tech/threads'])
})

test('posts that arrive while the list is on its way are on it once, and not asked for', async () => {
  const op = posts.get(slug)![0]!
  draw(List)
  await connect()
  draw(null)
  await until(() => topics.length === 0)
  queryClient.removeQueries({ queryKey: boardKeys.threads('tech') })
  asked.length = 0
  let go = () => {}
  hold = new Promise<void>((done) => (go = done))
  draw(List)
  await until(() => asked.length > 0)
  live('late', op + 5)
  live(slug, op + 6)
  go()
  await rest()
  assert.deepEqual(cards, [{ slug, replies: 1 }, { slug: 'late', replies: 0 }])
  assert.deepEqual(asked, ['/api/boards/tech/threads'])
})

test('a list catch-up that fails keeps the list, shows no error and is not repeated', async () => {
  const op = posts.get(slug)![0]!
  stale = oldCopy()
  posts.set('late', [op + 5])
  broken = (url) => url.searchParams.has('seen')
  draw(List)
  await connect()
  assert.deepEqual(cards.map((item) => item.slug), [slug])
  assert.equal(failure, null)
  assert.equal(seen().length, 1)
})

test('a reply removed before the list catch-up answers is neither counted nor shown', async () => {
  const op = posts.get(slug)![0]!
  stale = oldCopy()
  posts.set(slug, [op, op + 1, op + 2])
  draw(List)
  await rest()
  let go = () => {}
  hold = new Promise<void>((done) => (go = done))
  const on = connect()
  await until(() => seen().length > 0)
  hear({ type: 'board_post_removed', board: 'tech', slug, postId: op + 2, images: 0, last: [] })
  go()
  await on
  assert.deepEqual(cards, [{ slug, replies: 1 }])
  assert.equal(seen().length, 1)
})

test('the home feed gets what was posted before it was connected', async () => {
  const op = posts.get(slug)![0]!
  stale = oldCopy()
  posts.set(slug, [op, op + 1])
  draw(Home)
  await rest()
  assert.deepEqual(shown, [op])
  await connect()
  assert.deepEqual(shown, [op + 1, op])
  assert.deepEqual(asked, ['/api/feed', `/api/feed?seen=${op + 1}`])
})

test('a reply made while the socket was down arrives even when a cache answers the reconnect with an older copy', async () => {
  const op = posts.get(slug)![0]!
  draw(Thread, { slug })
  await connect()
  live(slug, op + 1)
  await rest()
  const kept = new Map([[slug, [op, op + 1]]])
  stale = (url) => (Number(url.searchParams.get('seen')) > op + 1 ? undefined : kept)
  link(false)
  posts.set(slug, [op, op + 1, op + 2])
  await connect()
  assert.deepEqual(shown, [op, op + 1, op + 2])
})

function tellNewest() {
  for (const topic of topics) {
    const found = truth(topic)
    if (found) hear({ type: 'newest', topic, ...found })
  }
}

test('replies lost while the socket stayed open arrive once the page is told it fell behind, even after a later one', async () => {
  const op = posts.get(slug)![0]!
  draw(Thread, { slug })
  await connect()
  live(slug, op + 1)
  await rest()
  posts.set(slug, [op, op + 1, op + 2, op + 3])
  hear({ type: 'behind' })
  live(slug, op + 4)
  await rest()
  assert.deepEqual(shown, [op, op + 1, op + 4])
  assert.equal(asked.length, 1)
  tellNewest()
  await rest()
  assert.deepEqual(shown, [op, op + 1, op + 2, op + 3, op + 4])
  assert.equal(seen().length, 1)
  live(slug, op + 5)
  tellNewest()
  await rest()
  assert.equal(asked.length, 2)
})

test('falling behind with nothing of the page lost asks for nothing', async () => {
  const op = posts.get(slug)![0]!
  draw(Thread, { slug })
  await connect()
  live(slug, op + 1)
  hear({ type: 'behind' })
  tellNewest()
  await rest()
  assert.deepEqual(shown, [op, op + 1])
  assert.equal(asked.length, 1)
})

test('falling behind again over the same post does not ask again, a newer post does', async () => {
  const op = posts.get(slug)![0]!
  draw(List)
  await connect()
  broken = (url) => url.searchParams.has('seen')
  posts.set('late', [op + 5])
  for (let i = 0; i < 3; i++) {
    hear({ type: 'behind' })
    tellNewest()
    await rest()
  }
  assert.equal(seen().length, 1)
  assert.equal(failure, null)
  broken = null
  posts.set('later', [op + 6])
  hear({ type: 'behind' })
  tellNewest()
  await rest()
  assert.equal(seen().length, 2)
  assert.deepEqual(cards.map((item) => item.slug), ['later', 'late', slug])
})

test('the home feed gets what was lost while the socket stayed open', async () => {
  const op = posts.get(slug)![0]!
  draw(Home)
  await connect()
  posts.set(slug, [op, op + 1])
  hear({ type: 'behind' })
  tellNewest()
  await rest()
  assert.deepEqual(shown, [op + 1, op])
  assert.deepEqual(asked, ['/api/feed', `/api/feed?seen=${op + 1}`])
})

async function waitingUnderTheMouse(id: number) {
  draw(Home)
  await connect()
  setFeedHover(true)
  live(slug, id)
  await rest()
  assert.deepEqual(shown, [id - 1])
  link(false)
}

test('a post removed while the link was down stays gone when the mouse leaves the list', async () => {
  const op = posts.get(slug)![0]!
  await waitingUnderTheMouse(op + 1)
  posts.set(slug, [op])
  await connect()
  assert.deepEqual(shown, [op])
  setFeedHover(false)
  await rest()
  assert.deepEqual(shown, [op])
})

test('a post made while the link was down stays above the one that waited under the mouse', async () => {
  const op = posts.get(slug)![0]!
  await waitingUnderTheMouse(op + 1)
  posts.set(slug, [op, op + 1, op + 2])
  await connect()
  setFeedHover(false)
  await rest()
  assert.deepEqual(shown, [op + 2, op + 1, op])
  live(slug, op + 3)
  await rest()
  assert.deepEqual(shown, [op + 3, op + 2, op + 1, op])
})

test('a post that waits under the mouse is not lost when the list cannot be read again', async () => {
  const op = posts.get(slug)![0]!
  queryClient.setDefaultOptions({ queries: { retryDelay: 1 } })
  await waitingUnderTheMouse(op + 1)
  broken = () => true
  await connect()
  assert.deepEqual(shown, [op])
  setFeedHover(false)
  await rest()
  assert.deepEqual(shown, [op + 1, op])
})

test('a post that waits under the mouse is not lost when a cache answers with an older copy', async () => {
  const op = posts.get(slug)![0]!
  stale = (url) => (Number(url.searchParams.get('seen')) > op ? undefined : new Map([[slug, [op]]]))
  await waitingUnderTheMouse(op + 1)
  newest = () => null
  await connect()
  setFeedHover(false)
  await rest()
  assert.deepEqual(shown, [op + 1, op])
})

test('a post that came while the list was read and was removed before it was read again stays gone', async () => {
  const op = posts.get(slug)![0]!
  draw(Home)
  await connect()
  setFeedHover(true)
  link(false)
  let go = () => {}
  hold = new Promise<void>((done) => (go = done))
  const asks = asked.length
  link(true)
  await until(() => asked.length > asks)
  live(slug, op + 1)
  link(false)
  posts.set(slug, [op])
  const again = asked.length
  link(true)
  await until(() => asked.length > again)
  go()
  await rest()
  assert.deepEqual(shown, [op])
  setFeedHover(false)
  await rest()
  assert.deepEqual(shown, [op])
})
