import assert from 'node:assert/strict'
import { afterEach, mock, test } from 'node:test'

await import('./alias.ts')

const { queryClient } = await import('../src/infra/query-client.ts')
const { boardKeys, takePost, useBoardEvents, useThreadPosts } = await import('../src/app/board/data.ts')
const { QueryClientProvider } = await import('@tanstack/react-query')
const { createElement, useLayoutEffect } = await import('react')

const page = Object.assign(new EventTarget(), { nodeType: 9, nodeName: '#document', activeElement: null })
const box = Object.assign(new EventTarget(), { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: page, textContent: '' })
Object.assign(globalThis, { window: globalThis, document: page, HTMLIFrameElement: class {} })
const { createRoot } = await import('react-dom/client')

const port = { onmessage: null as ((event: { data: unknown }) => void) | null, start() {}, postMessage() {}, close() {} }
Object.assign(globalThis, { addEventListener() {}, removeEventListener() {}, SharedWorker: class { port = port } })
const { startEvents } = await import('../src/infra/events.ts')
mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
startEvents()
mock.timers.reset()

function removedLive(slug: string, postId: number) {
  assert.ok(port.onmessage)
  port.onmessage({ data: { kind: 'frame', frame: { type: 'board_post_removed', board: 'tech', slug, postId } } })
}

const PAGE = 200
const server = new Map<string, number[]>()
const numbers = new Map<string, { replies: number; images: number; lastPostAt: number }>()
const pastTheCache = new Map<string, { replies: number; images: number; lastPostAt: number }>()
const asked: string[] = []
let edge: ((path: string) => number[] | undefined) | null = null
let broken = false
let onItsWay: Promise<void> | null = null

const post = (id: number) => ({ id, text: `post ${id}`, at: id, op: id === 1, images: [], audio: null, file: null, reply: null })

function answer(path: string): Response {
  const url = new URL(path, 'http://local')
  const slug = url.pathname.split('/').at(-1)!
  const after = Number(url.searchParams.get('after'))
  const left = (edge?.(path) ?? server.get(slug) ?? []).filter((id) => id > after)
  const now = pastTheCache.get(slug)
  const count = now && Number(url.searchParams.get('seen')) >= now.lastPostAt ? now : numbers.get(slug)
  const thread = { subject: slug, archived: false, closed: false, posts: left.slice(0, PAGE).map(post), hasMoreAfter: left.length > PAGE, ...count }
  return new Response(JSON.stringify({ board: { slug: 'tech', title: 'tech' }, thread }))
}

globalThis.fetch = (async (path: string) => {
  asked.push(path)
  if (broken) return new Response('{"error":"down"}', { status: 404 })
  const made = answer(path)
  await onItsWay
  return made
}) as typeof fetch

let shown: number[] | null = null
const seen: (number[] | null)[] = []
let view: ReturnType<typeof useThreadPosts>

function Reader({ slug }: { slug: string }) {
  const posts = useThreadPosts('tech', slug)
  useBoardEvents('tech', slug)
  useLayoutEffect(() => {
    view = posts
    shown = posts.thread?.posts.map((item) => item.id) ?? null
    seen.push(shown)
  })
  return null
}

const root = createRoot(box as unknown as Element)

async function rest() {
  let quiet = 0
  let before = -1
  while (quiet < 5) {
    await new Promise((done) => setTimeout(done, 5))
    quiet = queryClient.isFetching() === 0 && seen.length === before ? quiet + 1 : 0
    before = seen.length
  }
}

async function open(slug: string | null) {
  seen.length = 0
  asked.length = 0
  root.render(slug === null ? null : createElement(QueryClientProvider, { client: queryClient }, createElement(Reader, { slug })))
  await rest()
}

afterEach(async () => {
  edge = null
  broken = false
  onItsWay = null
  numbers.clear()
  pastTheCache.clear()
  await open(null)
  queryClient.clear()
})

test('replies made while another thread was open are there on return', async () => {
  server.set('a', [1, 2]).set('b', [10])
  await open('a')
  assert.deepEqual(shown, [1, 2])
  assert.equal(asked.length, 1)
  await open('b')
  server.set('a', [1, 2, 3])
  await open('a')
  assert.deepEqual(seen.find((ids) => ids?.[0] === 1), [1, 2])
  assert.ok(!seen.includes(null))
  assert.deepEqual(shown, [1, 2, 3])
  assert.equal(asked.length, 1)
})

test('replies made while away from the boards are there on return', async () => {
  server.set('a', [1, 2])
  await open('a')
  await open(null)
  server.set('a', [1, 2, 3])
  await open('a')
  assert.deepEqual(seen[0], [1, 2])
  assert.deepEqual(shown, [1, 2, 3])
})

test('a shared copy from before a live reply does not take that reply away on return', async () => {
  server.set('a', [1, 2]).set('b', [10])
  await open('a')
  takePost('tech', 'a', post(3))
  await open('b')
  const old = '/api/boards/tech/threads/a?after=0'
  edge = (path) => (path === old ? [1, 2] : undefined)
  server.set('a', [1, 2, 3, 4])
  await open('a')
  assert.ok(seen.every((ids) => ids?.[0] === 10 || ids?.includes(3)))
  assert.deepEqual(shown, [1, 2, 3, 4])
})

test('a removed reply is gone on return', async () => {
  server.set('a', [1, 2, 3]).set('b', [10])
  await open('a')
  await open('b')
  server.set('a', [1, 2])
  await open('a')
  assert.deepEqual(shown, [1, 2])
})

test('a long thread still loads on after a return, and after a return that failed', async () => {
  const long = Array.from({ length: 250 }, (_, i) => i + 1)
  server.set('a', long).set('b', [1000])
  await open('a')
  assert.equal(shown?.length, 200)
  assert.equal(view.more, true)
  await open('b')
  await open('a')
  assert.equal(shown?.length, 200)
  assert.equal(view.more, true)
  await open('b')
  broken = true
  await open('a')
  assert.equal(shown?.length, 200)
  assert.equal(view.more, true)
  broken = false
  assert.equal(await view.loadMore(), null)
  await rest()
  assert.equal(shown?.length, 250)
})

test('the first visit asks once and names no post', async () => {
  server.set('fresh', [1, 2])
  await open('fresh')
  assert.deepEqual(asked, ['/api/boards/tech/threads/fresh?after=0'])
  assert.ok(queryClient.getQueryData(boardKeys.thread('tech', 'fresh')))
})

test('a reply removed while the thread is being asked for again stays gone', async () => {
  server.set('a', [2001, 2002, 2003]).set('b', [10])
  await open('a')
  await open('b')
  let land = () => {}
  onItsWay = new Promise((done) => (land = done))
  const back = open('a')
  while (asked.length === 0 || !shown?.includes(2003)) await new Promise((done) => setTimeout(done, 1))
  removedLive('a', 2003)
  land()
  await back
  assert.equal(asked.length, 1)
  assert.deepEqual(shown, [2001, 2002])
})

test('a shared copy from before a removal does not bring that reply back', async () => {
  server.set('a', [2101, 2102, 2103]).set('b', [10])
  await open('a')
  await open('b')
  removedLive('a', 2103)
  edge = (path) => (path.includes('/a?') ? [2101, 2102, 2103] : undefined)
  await open('a')
  assert.equal(asked.length, 1)
  assert.deepEqual(shown, [2101, 2102])
})

test('a long thread loads on past a removed reply that ends a page, without one that was waiting', async () => {
  const long = Array.from({ length: 250 }, (_, i) => 3001 + i)
  server.set('a', long).set('b', [10])
  await open('a')
  takePost('tech', 'a', post(3251))
  await open('b')
  removedLive('a', 3200)
  removedLive('a', 3251)
  await open('a')
  assert.equal(shown?.length, 199)
  asked.length = 0
  assert.equal(await view.loadToEnd(), null)
  await rest()
  assert.deepEqual(asked, ['/api/boards/tech/threads/a?after=3200'])
  assert.deepEqual(shown, long.filter((id) => id !== 3200))
})

test('a reload to the end that hangs gives way to the next one', async () => {
  const long = Array.from({ length: 500 }, (_, i) => 5001 + i)
  server.set('a', long)
  await open('a')
  asked.length = 0
  onItsWay = new Promise(() => {})
  const hung = view.loadToEnd()
  await new Promise((done) => setTimeout(done, 20))
  onItsWay = null
  assert.equal(await view.loadToEnd(), null)
  assert.equal(await hung, null)
  await rest()
  const path = '/api/boards/tech/threads/a?after='
  assert.deepEqual(asked, [`${path}5200`, `${path}5200`, `${path}5400`])
  assert.deepEqual(shown, long)
})

test('a reply to a long thread stays counted when it beats the first answer, and after a return', async () => {
  const long = Array.from({ length: 250 }, (_, i) => 7001 + i)
  const count = () => [view.thread?.replies, view.thread?.lastPostAt]
  server.set('count', long).set('b', [10])
  numbers.set('count', { replies: 249, images: 0, lastPostAt: 7250 })
  let land = () => {}
  onItsWay = new Promise((done) => (land = done))
  const first = open('count')
  while (asked.length === 0) await new Promise((done) => setTimeout(done, 1))
  pastTheCache.set('count', { replies: 250, images: 0, lastPostAt: 7251 })
  takePost('tech', 'count', post(7251))
  land()
  await first
  assert.deepEqual(count(), [250, 7251])
  await open('b')
  await open('count')
  assert.equal(asked.length, 1)
  assert.deepEqual(count(), [250, 7251])
  await open('b')
  numbers.set('count', { replies: 250, images: 0, lastPostAt: 7251 })
  await open('count')
  assert.deepEqual(count(), [250, 7251])
  assert.deepEqual(shown, long.slice(0, PAGE))
})
