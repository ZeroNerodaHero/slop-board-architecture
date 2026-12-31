import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

await import('./alias.ts')

const page = Object.assign(new EventTarget(), { nodeType: 9, nodeName: '#document', activeElement: null, visibilityState: 'visible' })
const box = Object.assign(new EventTarget(), { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: page, textContent: '' })
Object.assign(globalThis, { window: globalThis, document: page, HTMLIFrameElement: class {}, location: new URL('http://local/board/tech') })
Object.assign(globalThis, { addEventListener: () => undefined, removeEventListener: () => undefined })

let topics: string[] = []
let online = false
let tells = true

const port = {
  onmessage: null as ((e: { data: object }) => void) | null,
  start() {},
  close() {},
  postMessage(msg: { kind: string; topics?: string[] }) {
    if (msg.kind === 'set') topics = msg.topics ?? []
    if (msg.kind !== 'fresh' || !online || !tells) return
    for (const topic of msg.topics ?? []) {
      const last = topic === `board:tech:${slug}` && topics.includes(topic) && stored.at(-1)
      if (last) queueMicrotask(() => hear({ type: 'newest', topic, post: last }))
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
const { boardKeys, takePost, useBoardEvents, useThreadPosts } = await import('../src/app/board/data.ts')
const { QueryClientProvider } = await import('@tanstack/react-query')
const { createElement, useLayoutEffect } = await import('react')
const { createRoot } = await import('react-dom/client')

const PAGE = 200
const LONG = 250
let slugs = 0
let slug = ''
let stored: number[] = []
let copies: Map<string, string> | null = null
let hold: Promise<void> | null = null
const asked: string[] = []

const post = (id: number) => ({ id, text: `post ${id}`, at: id, op: false, images: [], audio: null, file: null, reply: null })

function answer(path: string): string {
  const url = new URL(path, 'http://local')
  const left = stored.filter((id) => id > Number(url.searchParams.get('after')))
  const thread = { subject: slug, archived: false, closed: false, posts: left.slice(0, PAGE).map(post), hasMoreAfter: left.length > PAGE, replies: stored.length - 1, images: 0, lastPostAt: stored.at(-1) }
  return JSON.stringify({ board: { slug: 'tech', title: 'tech' }, thread })
}

globalThis.fetch = (async (path: string) => {
  asked.push(path)
  const body = copies?.get(path) ?? answer(path)
  copies?.set(path, body)
  await hold
  return new Response(body)
}) as typeof fetch

let view: ReturnType<typeof useThreadPosts>
let shown: number[] = []
let doubled = false
let ghosts: number[] = []
const gone = new Set<number>()

function Thread() {
  const posts = useThreadPosts('tech', slug)
  useBoardEvents('tech', slug)
  useLayoutEffect(() => {
    view = posts
    shown = posts.thread?.posts.map((item) => item.id) ?? []
    doubled ||= new Set(shown).size !== shown.length
    ghosts = shown.filter((id) => gone.has(id))
  })
  return null
}

function Beside() {
  useBoardEvents('tech', slug)
  return null
}

const root = createRoot(box as unknown as Element)
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

async function rest() {
  let quiet = 0
  let before = ''
  while (quiet < 8) {
    await sleep(4)
    const now = JSON.stringify([asked.length, shown.length, topics])
    quiet = queryClient.isFetching() === 0 && now === before ? quiet + 1 : 0
    before = now
  }
}

function draw(...views: (typeof Thread)[]) {
  root.render(createElement(QueryClientProvider, { client: queryClient }, ...views.map((item) => createElement(item, { key: item.name }))))
}

async function open(...views: (typeof Thread)[]) {
  draw(...views)
  await rest()
}

function replied(): number {
  const id = Math.max(...stored, ...gone) + 1
  stored = [...stored, id]
  if (online && topics.includes(`board:tech:${slug}`)) hear({ type: 'board_post', board: 'tech', slug, post: post(id), closed: false })
  return id
}

function removed(id: number) {
  gone.add(id)
  stored = stored.filter((item) => item !== id)
  if (online && topics.includes('board:feed')) hear({ type: 'board_post_removed', board: 'tech', slug, postId: id, images: 0, last: stored.slice(-3).map((no) => ({ no, name: null, at: no, text: '', thumb: null })) })
}

async function toEnd() {
  assert.equal(await view.loadToEnd(), null)
  await rest()
}

function held(): Promise<void> & { go: () => void } {
  let go = () => {}
  const wait = new Promise<void>((done) => (go = done))
  hold = wait
  return Object.assign(wait, {
    go: () => {
      hold = null
      go()
    }
  })
}

const counted = () => [view.thread?.replies, view.thread?.lastPostAt]
const truth = () => [stored.length - 1, stored.at(-1)]

function allRight() {
  assert.deepEqual(ghosts, [])
  assert.deepEqual(shown, stored)
  assert.equal(view.thread?.replies, stored.length - 1)
  assert.equal(doubled, false)
}

mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
startEvents()
mock.timers.reset()

beforeEach(async () => {
  slug = `long${++slugs}`
  stored = Array.from({ length: LONG }, (_, i) => slugs * 10_000 + i)
  copies = null
  tells = true
  gone.clear()
  doubled = false
  link(true)
  asked.length = 0
})

afterEach(async () => {
  hold = null
  await open()
  link(false)
  queryClient.clear()
  shown = []
})

test('a reply that waited for the last page is not put on it once the thread was left', async () => {
  await open(Thread)
  const late = stored.at(-1)! + 1
  takePost('tech', slug, post(late))
  await open()
  const last = JSON.parse(answer(`/x?after=${stored[PAGE - 1]}`))
  queryClient.setQueryData(boardKeys.thread('tech', slug), { pages: [last], pageParams: [0] })
  link(false)
  const answerLate = held()
  draw(Thread)
  await sleep(40)
  const drawn = shown
  answerLate.go()
  await rest()
  assert.deepEqual(drawn, stored.slice(PAGE))
})

test('a reply deleted while away does not come back at the end of a long thread, nor in its count', async () => {
  await open(Thread)
  const id = replied()
  await rest()
  assert.deepEqual(counted(), truth())
  await open()
  removed(id)
  await open(Thread)
  assert.deepEqual(counted(), truth())
  await toEnd()
  allRight()
})

test('a reply deleted while the connection was lost does not come back in an open thread', async () => {
  await open(Thread)
  const id = replied()
  await rest()
  link(false)
  removed(id)
  link(true)
  await rest()
  assert.deepEqual(counted(), truth())
  await toEnd()
  allRight()
})

for (const [way, away] of [
  ['after leaving', async () => {
    await open()
    await open(Thread)
  }],
  ['after a lost connection', async () => {
    link(false)
    link(true)
    await rest()
  }]
] as const) {
  test(`a reply that was not deleted is there once and counted ${way}, also when a cache holds older copies`, async () => {
    for (const [kept, told] of [[false, true], [true, true], [true, false]]) {
      copies = kept ? new Map() : null
      tells = told!
      await open(Thread)
      await toEnd()
      await open()
      queryClient.clear()
      await open(Thread)
      replied()
      await rest()
      await away()
      assert.deepEqual(counted(), truth())
      replied()
      await rest()
      assert.deepEqual(counted(), truth())
      await toEnd()
      allRight()
      await open()
      queryClient.clear()
    }
  })

  test(`a reply that came while the last page was loading is there once and counted ${way}`, async () => {
    tells = false
    await open(Thread)
    const answerLate = held()
    const end = view.loadToEnd()
    await sleep(10)
    replied()
    const back = away()
    await sleep(30)
    answerLate.go()
    await back
    await end
    await rest()
    await toEnd()
    allRight()
  })

  test(`a reply that came while the first page was loading is counted ${way}`, async () => {
    tells = false
    const answerLate = held()
    draw(Thread)
    await sleep(20)
    replied()
    const back = away()
    await sleep(30)
    answerLate.go()
    await back
    await rest()
    assert.deepEqual(counted(), truth())
    await toEnd()
    allRight()
  })
}

test('left while the last page was loading, the thread still ends with the reply that came', async () => {
  tells = false
  await open(Thread)
  const answerLate = held()
  void view.loadToEnd()
  await sleep(10)
  replied()
  draw()
  await sleep(20)
  answerLate.go()
  await rest()
  await open(Thread)
  allRight()
})

test('two listeners of one thread show a reply once, and it stays when one of them goes', async () => {
  tells = false
  copies = new Map()
  await open(Thread, Beside)
  const answerLate = held()
  const end = view.loadToEnd()
  await sleep(10)
  replied()
  draw(Thread)
  await sleep(20)
  answerLate.go()
  await end
  await rest()
  await toEnd()
  allRight()
})

test('an own reply is there once and counted, sent in the thread or answered after leaving it', async () => {
  await open(Thread)
  const own = replied()
  takePost('tech', slug, post(own))
  await rest()
  assert.deepEqual(counted(), truth())
  await toEnd()
  allRight()
  await open()
  queryClient.clear()
  await open(Thread)
  await open()
  takePost('tech', slug, post(replied()))
  await open(Thread)
  assert.deepEqual(counted(), truth())
  await toEnd()
  allRight()
})

test('an own reply that was answered after leaving and then deleted does not come back', async () => {
  await open(Thread)
  await open()
  const own = replied()
  takePost('tech', slug, post(own))
  removed(own)
  await open(Thread)
  assert.deepEqual(counted(), truth())
  await toEnd()
  allRight()
})
