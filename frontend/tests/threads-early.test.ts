import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { afterEach, beforeEach, mock, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

registerHooks({
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context)
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext }
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true }
  }
})
await import('./alias.ts')

const page = Object.assign(new EventTarget(), { nodeType: 9, nodeName: '#document', activeElement: null, visibilityState: 'visible' })
const box = Object.assign(new EventTarget(), { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: page, textContent: '' })
Object.assign(globalThis, { window: globalThis, document: page, HTMLIFrameElement: class {}, __BUILD__: 'b1', location: new URL('http://local/') })
const saved = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => void saved.set(key, value), removeItem: (key: string) => void saved.delete(key) } })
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
    if (msg.kind === 'fresh' && online && topics.includes('board:feed')) queueMicrotask(() => hear({ type: 'newest', topic: 'board:feed', boards: newest() }))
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
const { boardKeys, useBoards, useEveryBoardThreads, useFeedFrames, useThreads } = await import('../src/app/board/data.ts')
const { useBulletinSource } = await import('../src/app/home/bulletin-window.ts')
const { writeLocalFilters } = await import('../src/contracts/board-filters.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { store } = await import('../src/infra/store.ts')
const { useHeldFeed } = await import('../src/app/home/feed-hold.ts')
const { QueryClientProvider } = await import('@tanstack/react-query')
const { createElement, Fragment, useEffect } = await import('react')
const { createRoot } = await import('react-dom/client')

queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, gcTime: Infinity } })

type Thread = { board: string; slug: string; ids: number[]; closed: boolean }

const BOARDS = '/api/boards'
const ALL = '/api/board-threads'
const ownList = (board: string) => `/api/boards/${board}/threads`

let boards: string[] = []
let threads: Thread[] = []
let asked: string[] = []
let holds: Record<string, Promise<unknown>> = {}
let broken: ((path: string) => boolean) | null = null

const newest = () => Object.fromEntries(boards.map((board) => [board, Math.max(0, ...threads.filter((item) => item.board === board).flatMap((item) => item.ids))]))
const card = ({ board, slug, ids, closed }: Thread) => ({
  slug, board, subject: slug, opNum: ids[0], createdAt: ids[0], bumpedAt: ids.at(-1), replies: ids.length - 1, images: 1, views: 0, archived: false, closed, sticky: false, sunk: false, excerpt: slug, thumb: null,
  last: ids.slice(1).slice(-3).map((no) => ({ no, name: null, at: no, text: `post ${no}`, thumb: null }))
})
const listOf = (board: string) => threads.filter((item) => item.board === board).map(card)

function answer(url: URL): object {
  if (url.pathname === BOARDS) return { boards: boards.map((slug) => ({ slug, title: slug, slots: 300, hue: 1 })), totals: {}, at: 1 }
  if (url.pathname === ALL) return { boards: boards.map((slug) => ({ slug, threads: listOf(slug), next: null })) }
  if (url.pathname === '/api/feed') return { posts: [] }
  return { board: {}, threads: listOf(url.pathname.split('/')[3]!), next: null }
}

globalThis.fetch = (async (path: string) => {
  const url = new URL(path, 'http://local')
  if (url.pathname.startsWith('/api/board')) asked.push(path)
  const body = JSON.stringify(answer(url))
  const failing = broken?.(path)
  await holds[url.pathname]
  return failing ? new Response('{"error":"down"}', { status: 503 }) : new Response(body)
}) as typeof fetch

let shown: Record<string, number> = {}
let show = ''
let closed: string[] = []

function Home() {
  useHeldFeed()
  const source = useBulletinSource()
  useEffect(() => {
    show = source.show
    shown = Object.fromEntries((source.show === 'tiles' ? source.pool : []).map((item) => [item.id, item.replies]))
  })
  return null
}

function Index() {
  useFeedFrames()
  const listed = useBoards().data?.boards
  const { lists, settled } = useEveryBoardThreads(listed)
  useEffect(() => {
    show = listed && settled ? 'tiles' : 'outline'
    shown = Object.fromEntries(lists.flatMap(({ board, cards }) => cards.map((item) => [`${board.slug}/${item.slug}`, item.replies])))
  })
  return null
}

function TwoReaders() {
  return createElement(Fragment, null, createElement(Home), createElement(Index))
}

function OneBoard() {
  useFeedFrames()
  useThreads('tech')
  return null
}

const root = createRoot(box as unknown as Element)
const draw = (view: Parameters<typeof createElement>[0] | null) => root.render(view && createElement(QueryClientProvider, { client: queryClient }, createElement(view)))
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

async function until(ready: () => boolean) {
  for (let i = 0; i < 400 && !ready(); i++) await sleep(5)
  assert.ok(ready())
}

function gate(path: string): () => void {
  let open = () => {}
  holds[path] = new Promise<void>((done) => (open = done))
  return open
}

async function settle() {
  await until(() => show === 'tiles' && queryClient.isFetching() === 0)
  await sleep(40)
  closed = boards.flatMap((board) => (queryClient.getQueryData<{ slug: string; closed: boolean }[]>(boardKeys.threads(board)) ?? []).filter((item) => item.closed).map((item) => item.slug))
}

const count = (path: string) => asked.filter((item) => item === path).length
const post = (board: string, slug: string, id: number, kind: 'thread' | 'reply') => {
  const held = threads.find((item) => item.slug === slug)
  if (held) held.ids = [...held.ids, id]
  else threads.push({ board, slug, ids: [id], closed: false })
  hear({ type: 'board_feed', postId: id, board, slug, subject: slug, kind, text: `post ${id}`, images: [], reply: null, at: id, closed: false, sunk: false })
}

mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
startEvents()
mock.timers.reset()

let ids = 0

beforeEach(() => {
  store.set(meAtom, null)
  ids += 100
  boards = ['tech', 'art']
  threads = [
    { board: 'tech', slug: 'a', ids: [ids + 1, ids + 2], closed: false },
    { board: 'art', slug: 'b', ids: [ids + 3], closed: false }
  ]
})

afterEach(async () => {
  holds = {}
  broken = null
  mock.restoreAll()
  draw(null)
  await until(() => topics.length === 0)
  await sleep(20)
  queryClient.clear()
  link(false)
  asked = []
  shown = {}
  show = ''
  writeLocalFilters({ words: [] })
})

for (const [name, Page] of [['home', Home], ['the board index', Index]] as const) {
  test(`${name}: asks for its threads while the board list is still on its way, once`, async () => {
    const listed = gate(BOARDS)
    draw(Page)
    await until(() => asked.length > 0)
    await sleep(20)
    assert.deepEqual(asked, [BOARDS, ALL])
    assert.equal(show, 'outline')
    listed()
    await settle()
    assert.deepEqual(shown, { 'tech/a': 1, 'art/b': 0 })
    assert.deepEqual(asked, [BOARDS, ALL])
  })

  test(`${name}: an answer still on its way when the board list lands is waited for, not asked again`, async () => {
    const landed = gate(ALL)
    draw(Page)
    await until(() => queryClient.getQueryData(boardKeys.boards) !== undefined)
    await sleep(30)
    assert.deepEqual(asked, [BOARDS, ALL])
    landed()
    await settle()
    assert.deepEqual(shown, { 'tech/a': 1, 'art/b': 0 })
    assert.deepEqual(asked, [BOARDS, ALL])
  })

  test(`${name}: with the board list held it asks once, and with the threads held it asks for nothing`, async () => {
    queryClient.setQueryData(boardKeys.boards, answer(new URL(BOARDS, 'http://local')))
    draw(Page)
    await settle()
    assert.deepEqual(asked, [ALL])
    draw(null)
    await until(() => topics.length === 0)
    draw(Page)
    await settle()
    assert.deepEqual(asked, [ALL])
  })

  test(`${name}: an answer that has grown old while the board list was missing is dropped and asked again`, async () => {
    const listed = gate(BOARDS)
    draw(Page)
    await until(() => asked.includes(ALL))
    await sleep(20)
    threads[0]!.ids.push(ids + 9)
    const now = Date.now()
    mock.method(Date, 'now', () => now + 6000)
    listed()
    await settle()
    assert.deepEqual(shown, { 'tech/a': 2, 'art/b': 0 })
    assert.deepEqual(asked, [BOARDS, ALL, ALL])
  })

  test(`${name}: an early answer that failed is asked once more, not board by board`, async () => {
    const listed = gate(BOARDS)
    broken = (path) => path === ALL
    draw(Page)
    await until(() => asked.includes(ALL))
    await sleep(20)
    broken = null
    listed()
    await settle()
    assert.deepEqual(shown, { 'tech/a': 1, 'art/b': 0 })
    assert.deepEqual(asked, [BOARDS, ALL, ALL])
  })

  test(`${name}: an early answer that fails after the board list landed falls back to each board`, async () => {
    const landed = gate(ALL)
    broken = (path) => path === ALL
    draw(Page)
    await until(() => queryClient.getQueryData(boardKeys.boards) !== undefined)
    await sleep(20)
    landed()
    await settle()
    assert.deepEqual(shown, { 'tech/a': 1, 'art/b': 0 })
    assert.deepEqual([...asked].sort(), [ALL, BOARDS, ownList('art'), ownList('tech')])
  })

  test(`${name}: a reply and a thread posted after the early answer are on the page`, async () => {
    link(true)
    const listed = gate(BOARDS)
    draw(Page)
    await until(() => asked.includes(ALL))
    await sleep(20)
    post('tech', 'a', ids + 10, 'reply')
    post('art', 'c', ids + 11, 'thread')
    await sleep(20)
    listed()
    await settle()
    assert.deepEqual(shown, { 'tech/a': 2, 'art/b': 0, 'art/c': 0 })
    assert.deepEqual([...asked].sort(), [ALL, `${ALL}?seen=${ids + 11}`, BOARDS])
  })

  test(`${name}: a reply made just before opening is on the page though the early answer is an old copy`, async () => {
    const listed = gate(BOARDS)
    draw(Page)
    await until(() => asked.includes(ALL))
    threads[0]!.ids.push(ids + 10)
    listed()
    await settle()
    assert.deepEqual(shown, { 'tech/a': 1, 'art/b': 0 })
    link(true)
    await sleep(30)
    await settle()
    assert.deepEqual(shown, { 'tech/a': 2, 'art/b': 0 })
    assert.deepEqual(asked, [BOARDS, ALL, `${ownList('tech')}?seen=${ids + 10}`])
  })

  test(`${name}: a thread closed after the early answer is shown closed`, async () => {
    link(true)
    const listed = gate(BOARDS)
    draw(Page)
    await until(() => asked.includes(ALL))
    await sleep(20)
    threads[0]!.closed = true
    hear({ type: 'board_thread_state', board: 'tech', slug: 'a', archived: false, closed: true, sticky: false, sunk: false })
    listed()
    await settle()
    assert.deepEqual(closed, ['a'])
    assert.deepEqual(asked, [BOARDS, ALL, ALL])
  })

  test(`${name}: an early answer from before a lost connection is dropped`, async () => {
    link(true)
    const listed = gate(BOARDS)
    draw(Page)
    await until(() => asked.includes(ALL))
    await sleep(20)
    link(false)
    threads = threads.filter((item) => item.slug !== 'b')
    link(true)
    await sleep(20)
    listed()
    await settle()
    assert.deepEqual(shown, { 'tech/a': 1 })
    assert.equal(count(ALL), 2)
  })

  test(`${name}: leaving before the board list lands leaves no answer behind`, async () => {
    const listed = gate(BOARDS)
    draw(Page)
    await until(() => asked.includes(ALL))
    await sleep(20)
    draw(null)
    await until(() => topics.length === 0)
    threads[0]!.ids.push(ids + 10)
    listed()
    await until(() => queryClient.getQueryData(boardKeys.boards) !== undefined)
    draw(Page)
    await settle()
    assert.deepEqual(shown, { 'tech/a': 2, 'art/b': 0 })
    assert.equal(count(ALL), 2)
  })

  test(`${name}: a site with one board uses the early answer too`, async () => {
    boards = ['tech']
    draw(Page)
    await settle()
    assert.deepEqual(shown, { 'tech/a': 1 })
    assert.deepEqual(asked, [BOARDS, ALL])
  })
}

test('the bulletin shows nothing before the hidden words are known, and never a hidden thread', async () => {
  store.set(meAtom, undefined)
  writeLocalFilters({ words: ['b'] })
  draw(Home)
  await until(() => asked.includes(ALL) && queryClient.isFetching() === 0)
  await sleep(40)
  assert.equal(show, 'outline')
  assert.deepEqual(shown, {})
  store.set(meAtom, null)
  await settle()
  assert.deepEqual(shown, { 'tech/a': 1 })
})

test('a word added while the home is open hides its thread without another ask', async () => {
  draw(Home)
  await settle()
  const asks = asked.length
  writeLocalFilters({ words: ['b'] })
  await sleep(40)
  assert.deepEqual(shown, { 'tech/a': 1 })
  writeLocalFilters({ words: [] })
  await sleep(40)
  assert.deepEqual(shown, { 'tech/a': 1, 'art/b': 0 })
  assert.equal(asked.length, asks)
})

test('going from home to the index before the board list lands shows what is true by then', async () => {
  const listed = gate(BOARDS)
  draw(Home)
  await until(() => asked.includes(ALL))
  await sleep(20)
  threads[0]!.ids.push(ids + 10)
  draw(Index)
  await sleep(20)
  listed()
  await settle()
  assert.deepEqual(shown, { 'tech/a': 2, 'art/b': 0 })
  assert.deepEqual(asked, [BOARDS, ALL, ALL])
})

test('the page of one board asks for its own list only', async () => {
  const listed = gate(BOARDS)
  draw(OneBoard)
  await until(() => asked.length > 1)
  await sleep(20)
  listed()
  await until(() => queryClient.isFetching() === 0)
  assert.deepEqual([...asked].sort(), [BOARDS, ownList('tech')])
})

test('home and the board index hand over the board list as it is, also while it is missing', () => {
  const read = (path: string) => readFileSync(new URL(`../src/app/${path}`, import.meta.url), 'utf8')
  assert.match(read('home/home-lists.ts'), /asked: boards\.data,/)
  assert.match(read('home/home-lists.ts'), /useEveryBoardThreads\(asked\?\.boards\)/)
  assert.match(read('board/index-page.tsx'), /useEveryBoardThreads\(listed\.data\?\.boards\)/)
})

test('two parts of one page that wait for the board list share one early question', async () => {
  const listed = gate(BOARDS)
  draw(TwoReaders)
  await until(() => asked.length > 0)
  await sleep(20)
  assert.deepEqual(asked, [BOARDS, ALL])
  listed()
  await settle()
  assert.deepEqual(asked, [BOARDS, ALL])
})
