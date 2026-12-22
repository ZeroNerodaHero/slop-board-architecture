import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

await import('./alias.ts')

const page = Object.assign(new EventTarget(), { nodeType: 9, nodeName: '#document', activeElement: null, visibilityState: 'visible' })
const box = Object.assign(new EventTarget(), { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: page, textContent: '' })
Object.assign(globalThis, { window: globalThis, document: page, HTMLIFrameElement: class {}, __BUILD__: 'b1', location: new URL('http://local/') })
Object.assign(globalThis, { addEventListener: () => undefined, removeEventListener: () => undefined })

type Said = { kind: string; topics?: string[] }

let online = false
let quietNewest = false
let topics: string[] = []

const port = {
  onmessage: null as ((e: { data: object }) => void) | null,
  start() {},
  close() {},
  postMessage(msg: Said) {
    if (msg.kind === 'set') topics = msg.topics ?? []
    if (msg.kind === 'fresh' && online && !quietNewest && topics.includes('board:feed')) queueMicrotask(tellNewest)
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
const { boardKeys, useEveryBoardThreads, useFeedFrames } = await import('../src/app/board/data.ts')
const { askEarly, dropEarly, freshRound } = await import('../src/app/board/lists.ts')
const { newLink } = await import('../src/app/board/newest.ts')
const { QueryClientProvider } = await import('@tanstack/react-query')
const { createElement, useEffect } = await import('react')
const { createRoot } = await import('react-dom/client')

interface Row {
  board: string
  slug: string
  ids: number[]
}

const ALL = '/api/board-threads'
const BOARDS = ['tech', 'meta', 'news', 'art'].map((slug) => ({ slug, title: slug, slots: 300 }))
const own = (board: string) => `/api/boards/${board}/threads`

let rows: Row[] = []
let edge: Map<string, string> | null = null
let hold: Promise<unknown> | null = null
let release = () => {}
let broken: ((path: string) => boolean) | null = null
const asked: string[] = []

const card = ({ board, slug, ids }: Row) => ({
  slug, board, subject: slug, opNum: ids[0], createdAt: ids[0], bumpedAt: ids.at(-1), replies: ids.length - 1, images: 1, views: 0, sticky: false, sunk: false, excerpt: slug, thumb: null,
  last: ids.slice(1).slice(-3).map((no) => ({ no, name: null, at: no, text: `post ${no}`, thumb: null }))
})
const cardsOf = (board: string) => rows.filter((row) => row.board === board).map(card).sort((a, b) => b.bumpedAt! - a.bumpedAt!)
const newestOf = (board: string) => Math.max(0, ...rows.filter((row) => row.board === board).flatMap((row) => row.ids))

function answer(path: string): string {
  if (path === '/api/boards') return JSON.stringify({ boards: BOARDS, totals: {}, at: 1 })
  if (path.startsWith(ALL)) return JSON.stringify({ boards: BOARDS.map(({ slug }) => ({ slug, threads: cardsOf(slug), next: null })) })
  return JSON.stringify({ board: {}, threads: cardsOf(path.split('/')[3]!), next: null })
}

globalThis.fetch = (async (path: string) => {
  if (path.includes('thread')) asked.push(path)
  const body = edge?.get(path) ?? answer(path)
  if (hold) await hold
  if (broken?.(path)) return new Response('{"error":"down"}', { status: 503 })
  return new Response(body)
}) as typeof fetch

let shown: Record<string, string[]> = {}

function Home() {
  const { lists } = useEveryBoardThreads(BOARDS as unknown as Parameters<typeof useEveryBoardThreads>[0])
  useFeedFrames()
  useEffect(() => {
    shown = Object.fromEntries(lists.map(({ board, cards }) => [board.slug, cards.map((item) => `${item.slug}:${item.replies}`)]))
  })
  return null
}

function tellNewest() {
  hear({ type: 'newest', topic: 'board:feed', boards: Object.fromEntries(BOARDS.map(({ slug }) => [slug, newestOf(slug)])) })
}

function posted(board: string, slug: string, id: number): object {
  const row = rows.find((item) => item.board === board && item.slug === slug)
  if (row) row.ids.push(id)
  else rows.push({ board, slug, ids: [id] })
  return { type: 'board_feed', postId: id, board, slug, subject: slug, kind: row ? 'reply' : 'thread', text: `post ${id}`, images: [], reply: null, at: id, closed: false, sunk: false }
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
    const now = JSON.stringify([asked.length, shown])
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

async function reconnect() {
  link(false)
  link(true)
  await rest()
}

let base = 0

mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
startEvents()
mock.timers.reset()

beforeEach(async () => {
  base += 1000
  queryClient.setDefaultOptions({ queries: { retryDelay: 1 } })
  rows = [
    { board: 'tech', slug: 'fan', ids: [base + 1, base + 4] },
    { board: 'meta', slug: 'rules', ids: [base + 2] },
    { board: 'news', slug: 'today', ids: [base + 3] }
  ]
  queryClient.setQueryData(boardKeys.boards, { boards: BOARDS, totals: {}, at: 1 })
  root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Home)))
  await until(() => topics.length > 0)
  link(true)
  await rest()
  assert.deepEqual(asked, [ALL])
  assert.deepEqual(shown, { tech: ['fan:1'], meta: ['rules:0'], news: ['today:0'], art: [] })
  asked.length = 0
})

afterEach(async () => {
  edge = null
  release()
  broken = null
  quietNewest = false
  root.render(null)
  await until(() => topics.length === 0)
  queryClient.clear()
  freshRound()
  dropEarly()
  newLink()
  link(false)
  asked.length = 0
})

test('a reconnect asks once for every board, past the copy the caches hold', async () => {
  edge = new Map([[ALL, answer(ALL)]])
  link(false)
  posted('tech', 'fan', base + 5)
  posted('meta', 'late', base + 6)
  posted('art', 'first', base + 7)
  link(true)
  await rest()
  assert.deepEqual(asked, [`${ALL}?seen=${base + 4}`])
  assert.deepEqual(shown, { tech: ['fan:2'], meta: ['late:0', 'rules:0'], news: ['today:0'], art: ['first:0'] })
})

test('posts made while the link was down show even when the caches hold an old copy of that very address', async () => {
  edge = new Map([[`${ALL}?seen=${base + 4}`, answer(ALL)]])
  link(false)
  posted('tech', 'fan', base + 5)
  posted('art', 'first', base + 6)
  link(true)
  await rest()
  assert.deepEqual(asked, [`${ALL}?seen=${base + 4}`, `${ALL}?seen=${base + 6}`])
  assert.deepEqual(shown, { tech: ['fan:2'], meta: ['rules:0'], news: ['today:0'], art: ['first:0'] })
})

test('one board still behind after the shared answer asks its own route', async () => {
  edge = new Map([[`${ALL}?seen=${base + 4}`, answer(ALL)]])
  link(false)
  posted('meta', 'rules', base + 5)
  link(true)
  await rest()
  assert.deepEqual(asked, [`${ALL}?seen=${base + 4}`, `${own('meta')}?seen=${base + 5}`])
  assert.deepEqual(shown.meta, ['rules:1'])
})

test('a board whose shared answer is older than what it holds asks its own route', async () => {
  const old = answer(ALL)
  hear(posted('meta', 'rules', base + 5))
  hear(posted('tech', 'fan', base + 6))
  await rest()
  rows.find((row) => row.slug === 'rules')!.ids.pop()
  const early = answer(ALL)
  rows.find((row) => row.slug === 'rules')!.ids.push(base + 5)
  assert.notEqual(early, old)
  edge = new Map([[`${ALL}?seen=${base + 6}`, early]])
  quietNewest = true
  await reconnect()
  assert.deepEqual(asked, [`${ALL}?seen=${base + 6}`, `${own('meta')}?seen=${base + 5}`])
  assert.deepEqual([shown.tech, shown.meta], [['fan:2'], ['rules:1']])
})

test('posts and removals that land while the shared answer is on its way are kept', async () => {
  holdAnswers()
  link(false)
  link(true)
  await until(() => asked.length > 0)
  hear(posted('news', 'today', base + 5))
  hear({ type: 'board_post_removed', board: 'tech', slug: 'fan', postId: base + 4, images: 0, last: [] })
  release()
  await rest()
  assert.deepEqual(asked, [`${ALL}?seen=${base + 4}`])
  assert.deepEqual(shown, { tech: ['fan:0'], meta: ['rules:0'], news: ['today:1'], art: [] })
})

test('a link that drops again while the lists are on their way asks the shared route again, not each board', async () => {
  holdAnswers()
  link(false)
  link(true)
  await until(() => asked.length === 1)
  posted('meta', 'rules', base + 5)
  link(false)
  link(true)
  await until(() => asked.length === 2)
  release()
  await rest()
  assert.ok(asked.every((path) => path.startsWith(`${ALL}?seen=`)), asked.join())
  assert.deepEqual(shown.meta, ['rules:1'])
})

test('a shared route that is down falls back to each board, and the next reconnect shares again', async () => {
  broken = (path) => path.startsWith(ALL)
  await reconnect()
  assert.deepEqual([...asked].sort(), [`${ALL}?seen=${base + 4}`, own('art'), `${own('meta')}?seen=${base + 2}`, `${own('news')}?seen=${base + 3}`, `${own('tech')}?seen=${base + 4}`])
  broken = () => true
  await reconnect()
  assert.deepEqual(shown, { tech: ['fan:1'], meta: ['rules:0'], news: ['today:0'], art: [] })
  broken = null
  asked.length = 0
  posted('news', 'today', base + 5)
  await reconnect()
  assert.deepEqual(asked, [`${ALL}?seen=${base + 4}`])
  assert.deepEqual(shown.news, ['today:1'])
})

test('an answer asked for early fills lists that are empty, and never stands in for a refetch', async () => {
  askEarly()
  await until(() => asked.length === 1)
  await sleep(5)
  posted('meta', 'rules', base + 5)
  await queryClient.invalidateQueries({ queryKey: boardKeys.threads('meta') })
  await rest()
  assert.deepEqual(asked, [ALL, `${own('meta')}?seen=${base + 2}`])
  assert.deepEqual(shown.meta, ['rules:1'])
})
